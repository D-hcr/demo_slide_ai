"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import ChatMessage, { ChatRole } from "./ChatMessage";
import ChatInput from "./ChatInput";
import KnowledgePanel from "./KnowledgePanel";
import { useKnowledge } from "./useKnowledge";
import type { SlideDeckResponse } from "@/types/slide";
import { readApiErrorInfo } from "@/lib/api/clientError";

type Message = {
  role: ChatRole;
  content: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function parseMessages(value: unknown): Message[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const record = asRecord(entry);
    if (!record || typeof record.content !== "string") return [];
    const role = record.role === "user" || record.role === "assistant" || record.role === "system"
      ? record.role
      : "assistant";
    return [{ role, content: record.content }];
  });
}

export default function ChatWorkspace({
  centered,
  deckId,
  onGeneratedOrUpdated,
  ensureDeckId, // ✅ NEW
  getActiveSlideId,
  beforeSend,
  onBusyChange,
  onInsertImage,
  filesRevision = 0,
  header,
  inputPlaceholder,
  offerDeck = true,
  panel,
}: {
  centered: boolean;
  deckId: string | null;
  onGeneratedOrUpdated: (deck: SlideDeckResponse | null, focusSlideId?: string) => void;
  /** Slide open in the editor, for commands such as "bu slaytı yenile". */
  getActiveSlideId: () => string | null;
  /** Saves pending editor changes; false means the command must not run. */
  beforeSend: () => Promise<boolean>;
  onBusyChange: (busy: boolean) => void;

  // ✅ deck yoksa otomatik oluşturup id döndürür
  ensureDeckId: () => Promise<string>;
  /** Puts an uploaded picture on the open slide. */
  onInsertImage?: (url: string, altText: string) => void;
  /** Changes when a file was added outside the chat. */
  filesRevision?: number;
  /** Shown above the messages while the panel is open. */
  header?: ReactNode;
  inputPlaceholder?: string;
  /** Offers to build a deck from the uploaded documents. */
  offerDeck?: boolean;
  /** Width and open state when the chat is one of the editor's columns. */
  panel?: { open: boolean; width: number; onToggle: () => void };
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [ownCollapsed, setCollapsed] = useState(false);
  const collapsed = panel && !centered ? !panel.open : ownCollapsed;
  const [progressStage, setProgressStage] = useState<"planner" | "composer" | "finalizing" | null>(null);
  const [rateLimitUntil, setRateLimitUntil] = useState(0);
  const [rateLimitRemaining, setRateLimitRemaining] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const knowledge = useKnowledge(deckId);
  const [dragging, setDragging] = useState(false);
  // "Bu görseli ekle" means the picture attached here last.
  const attachedImageRef = useRef<string | null>(null);
  const addFiles = (files: File[]) => {
    void knowledge.upload(files, ensureDeckId, (image) => { attachedImageRef.current = image.id; });
  };
  const refreshFiles = knowledge.refresh;
  useEffect(() => {
    if (filesRevision) refreshFiles();
  }, [filesRevision, refreshFiles]);

  // ✅ callback ref (deps yüzünden effect loop olmasın)
  const onGeneratedRef = useRef(onGeneratedOrUpdated);
  useEffect(() => {
    if (centered) {
      setCollapsed(false);
      return;
    }

    // Below 1280px the canvas needs the room; the panel then opens on demand.
    const media = window.matchMedia("(max-width: 1279px)");
    const update = () => setCollapsed(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [centered]);

  useEffect(() => {
    onGeneratedRef.current = onGeneratedOrUpdated;
  }, [onGeneratedOrUpdated]);

  // ✅ yalnızca "başarılı yükleme" sonrası işaretle
  const lastLoadedChatDeckIdRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    if (!deckId) {
      lastLoadedChatDeckIdRef.current = null;
      setMessages([]);
      setLoading(false);
      return () => {
        controller.abort();
      };
    }

    // ✅ aynı deckId başarılı yüklendiyse tekrar fetch atma
    if (lastLoadedChatDeckIdRef.current === deckId) return;

    setMessages([]);
    setLoading(true);

    (async () => {
      try {
        const res = await fetch(`/api/documents/${deckId}/chat`, {
          cache: "no-store",
          signal: controller.signal,
        });

        if (!res.ok) return;

        const data = asRecord(await res.json());
        if (cancelled) return;

        setMessages(parseMessages(data?.messages));

        lastLoadedChatDeckIdRef.current = deckId;
        onGeneratedRef.current((data?.deck ?? null) as SlideDeckResponse | null);
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [deckId]);

  useEffect(() => {
    if (!rateLimitUntil) {
      setRateLimitRemaining(0);
      return;
    }
    const update = () => {
      const remaining = Math.max(0, Math.ceil((rateLimitUntil - Date.now()) / 1_000));
      setRateLimitRemaining(remaining);
      if (!remaining) setRateLimitUntil(0);
    };
    update();
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  }, [rateLimitUntil]);

  async function handleSend(text: string) {
    if (loading || rateLimitRemaining > 0) return;
    setLoading(true);
    setProgressStage("planner");
    const controller = new AbortController();
    abortRef.current = controller;

    // optimistic
    setMessages((m) => [...m, { role: "user", content: text }]);
    setMessages((m) => [...m, { role: "system", content: "İşleniyor…" }]);

    try {
      // ✅ deckId yoksa otomatik oluştur
      const idToUse = deckId ?? (await ensureDeckId());
      if (!await beforeSend()) {
        throw new Error("Kaydedilmemiş değişiklikler kaydedilemediği için komut çalıştırılmadı.");
      }
      onBusyChange(true);
      setProgressStage("composer");
      const activeSlideId = getActiveSlideId();

      const res = await fetch(`/api/documents/${idToUse}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          commandId: crypto.randomUUID(),
          // Unsaved client IDs never reach the server: beforeSend has persisted them.
          ...(activeSlideId && !activeSlideId.startsWith("client-new-") ? { activeSlideId } : {}),
          ...(knowledge.hasDocuments ? { sourceMode: knowledge.mode } : {}),
          ...(attachedImageRef.current ? { imageId: attachedImageRef.current } : {}),
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const info = await readApiErrorInfo(res, "Chat failed");
        if (info.code === "AI_PROVIDER_RATE_LIMITED" && info.retryAfterSeconds) {
          setRateLimitUntil(Date.now() + info.retryAfterSeconds * 1_000);
        }
        const message = info.code === "AI_RESPONSE_INVALID" || info.code === "AI_OUTPUT_LIMIT_EXCEEDED"
          ? "İşlem tamamlanamadı; slayt korunuyor. Tekrar deneyebilirsiniz."
          : info.message;
        throw new Error(message);
      }

      const data = asRecord(await res.json());
      setProgressStage("finalizing");

      setMessages(parseMessages(data?.messages));

      // POST sonrası deck güncellendi
      onGeneratedRef.current(
        (data?.deck ?? null) as SlideDeckResponse | null,
        typeof data?.focusSlideId === "string" ? data.focusSlideId : undefined,
      );

      // ✅ bu deck için chat zaten yüklü sayılır
      lastLoadedChatDeckIdRef.current = idToUse;
      // The attached picture has been placed; a later "görseli değiştir" is a new wish.
      if (typeof data?.focusSlideId === "string" && /görsel|resim|resm|fotoğraf|image/i.test(text)) attachedImageRef.current = null;
      // A command may have taken pictures out of the documents.
      knowledge.refresh();
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setMessages((m) => m.filter((x) => x.role !== "system"));
        return;
      }
      setMessages((m) => m.filter((x) => x.role !== "system"));
      setMessages((m) => [
        ...m,
        { role: "assistant", content: error instanceof Error ? error.message : "Bir hata oluştu." },
      ]);
    } finally {
      abortRef.current = null;
      onBusyChange(false);
      setLoading(false);
      setProgressStage(null);
    }
  }

  function cancelGeneration() {
    abortRef.current?.abort();
  }

  const progressLabel = progressStage === "planner"
    ? "Sunum hazırlanıyor · plan oluşturuluyor"
    : progressStage === "composer"
      ? "Sunum hazırlanıyor · slaytlar yazılıyor"
      : progressStage === "finalizing"
        ? "Sunum hazırlanıyor · son kontroller"
        : undefined;

  return (
    <div
      aria-label="Sohbet"
      onDragOver={(event) => {
        if (collapsed || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        if (collapsed || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(false);
        addFiles(Array.from(event.dataTransfer.files));
      }}
      className={`relative flex min-h-0 flex-col bg-surface text-ink ${
        centered ? "flex-1 items-center" : collapsed ? "w-12 shrink-0 border-r border-line max-md:w-full max-md:border-b" : "w-80 shrink-0 border-r border-line max-md:max-h-[60vh] max-md:!w-full max-md:border-b"
      }`}
      style={panel && !centered && !collapsed ? { width: panel.width } : undefined}
    >
      {!centered ? (
        <button
          type="button"
          aria-label={collapsed ? "Sohbet panelini aç" : "Sohbet panelini daralt"}
          aria-expanded={!collapsed}
          onClick={() => panel ? panel.onToggle() : setCollapsed((value) => !value)}
          className="m-2 rounded-md border border-line px-2 py-1 text-sm text-muted hover:bg-subtle"
        >
          {collapsed ? "›" : "‹"}
        </button>
      ) : null}
      {dragging && !collapsed ? (
        <div className="pointer-events-none absolute inset-2 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-accent-soft/90 text-sm font-semibold text-accent-ink">
          Dosyayı buraya bırakın
        </div>
      ) : null}
      {!collapsed ? <>
      {header ? <div className="flex justify-center border-b border-line px-2 py-2">{header}</div> : null}
      <div
        className={`min-h-0 flex-1 overflow-y-auto p-4 w-full ${
          centered ? "max-w-3xl mx-auto" : ""
        }`}
      >
        {messages.length === 0 && !loading && (
          <div className="mx-auto mt-20 max-w-xl rounded-2xl border border-line bg-subtle p-8 text-center shadow-sm">
            <div lang="en" className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-accent-ink">Slide AI Studio</div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Fikrinizi sunuma dönüştürün</h1>
            <p className="mt-3 text-sm leading-6 text-ink-2">Konu, hedef kitle ve tonunuzu yazın. Önce bir anlatı planı, ardından düzenlenebilir 16:9 slaytlar hazırlanır.</p>
          </div>
        )}

        {messages.map((m, i) => (
          <ChatMessage key={i} role={m.role} content={m.content} />
        ))}
      </div>

      {/* ✅ artık deckId yok diye disable ETMİYORUZ */}
      <div className={`w-full ${centered ? "mx-auto max-w-3xl" : ""}`}>
        <KnowledgePanel
          files={knowledge.files}
          uploads={knowledge.uploads}
          mode={knowledge.mode}
          onModeChange={knowledge.setMode}
          onRemove={(file) => { void knowledge.remove(file); }}
          onDismiss={knowledge.dismiss}
          onInsertImage={onInsertImage ? (file) => { if (file.url) onInsertImage(file.url, file.fileName); } : undefined}
          onBuildDeck={offerDeck ? () => { void handleSend("Bu dokümana göre sunum oluştur"); } : undefined}
          notice={knowledge.notice}
          busy={loading}
          wordSearchOnly={knowledge.search?.method === "full-text"}
        />
        <ChatInput
          onFiles={knowledge.available ? addFiles : undefined}
          placeholder={inputPlaceholder}
          onSend={handleSend}
          disabled={loading}
          onCancel={loading ? cancelGeneration : undefined}
          progressLabel={progressLabel}
          rateLimitRemaining={rateLimitRemaining}
        />
      </div>
      </> : null}
    </div>
  );
}
