"use client";

import { useEffect, useRef, useState } from "react";
import ChatMessage, { ChatRole } from "./ChatMessage";
import ChatInput from "./ChatInput";
import type { SlideDeckResponse } from "@/types/slide";
import { readApiError } from "@/lib/api/clientError";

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
}: {
  centered: boolean;
  deckId: string | null;
  onGeneratedOrUpdated: (deck: SlideDeckResponse | null) => void;

  // ✅ deck yoksa otomatik oluşturup id döndürür
  ensureDeckId: () => Promise<string>;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);

  // ✅ callback ref (deps yüzünden effect loop olmasın)
  const onGeneratedRef = useRef(onGeneratedOrUpdated);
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

  async function handleSend(text: string) {
    setLoading(true);

    // optimistic
    setMessages((m) => [...m, { role: "user", content: text }]);
    setMessages((m) => [...m, { role: "system", content: "İşleniyor…" }]);

    try {
      // ✅ deckId yoksa otomatik oluştur
      const idToUse = deckId ?? (await ensureDeckId());

      const res = await fetch(`/api/documents/${idToUse}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });

      if (!res.ok) throw new Error(await readApiError(res, "Chat failed"));

      const data = asRecord(await res.json());

      setMessages(parseMessages(data?.messages));

      // POST sonrası deck güncellendi
      onGeneratedRef.current((data?.deck ?? null) as SlideDeckResponse | null);

      // ✅ bu deck için chat zaten yüklü sayılır
      lastLoadedChatDeckIdRef.current = idToUse;
    } catch (error: unknown) {
      setMessages((m) => m.filter((x) => x.role !== "system"));
      setMessages((m) => [
        ...m,
        { role: "assistant", content: error instanceof Error ? error.message : "Bir hata oluştu." },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className={`flex flex-col ${
        centered ? "flex-1 items-center" : "w-[420px] border-r border-zinc-800"
      }`}
    >
      <div
        className={`flex-1 overflow-y-auto p-6 w-full ${
          centered ? "max-w-3xl mx-auto" : ""
        }`}
      >
        {messages.length === 0 && !loading && (
          <div className="text-zinc-500 text-center mt-24">
            {/* ✅ deck yokken de yazıp gönderebilir (ilk mesaj otomatik deck açar) */}
            Sunum oluşturmak için konu yaz 👇 (örn: &quot;Güneş Sistemi hakkında 8 sayfalık sunum oluştur&quot;)
          </div>
        )}

        {messages.map((m, i) => (
          <ChatMessage key={i} role={m.role} content={m.content} />
        ))}
      </div>

      {/* ✅ artık deckId yok diye disable ETMİYORUZ */}
      <ChatInput onSend={handleSend} disabled={loading} />
    </div>
  );
}
