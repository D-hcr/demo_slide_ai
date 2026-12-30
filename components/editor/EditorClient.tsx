"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import type { SlideDeck, SlideDeckResponse } from "@/types/slide"
import { customThemeSchema, deckMetaSchema, slideSchema, themeNameSchema } from "@/server/validation/schemas"

import ChatWorkspace from "@/components/chat/ChatWorkspace"
import SlideWorkspace from "@/components/slides/SlideWorkspace"
import ModeSwitch from "@/components/layout/ModeSwitch"
import PanelHandle from "./PanelHandle"
import { requestPanel, setPanelContainer, setPanelOpen, usePanelLayout } from "./panelStore"
import { usePresentations } from "@/components/layout/presentations-context"
import { readApiError } from "@/lib/api/clientError"

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function parseSlides(value: unknown) {
  if (!Array.isArray(value)) return null
  const parsed = value.map((slide) => slideSchema.safeParse(slide))
  return parsed.every((slide) => slide.success)
    ? parsed.map((slide) => slide.data)
    : null
}

function normalizeDeck(raw: SlideDeckResponse): SlideDeck | null {
  const id = raw.id
  if (!id) return null

  const content = asRecord(raw.content)
  const artifact = asRecord(content?.artifact)
  const state = asRecord(artifact?.state)
  const artifactDeck = asRecord(state?.deck)

  const slides =
    parseSlides(raw.slides) ??
    parseSlides(raw.content) ??
    parseSlides(artifactDeck?.slides) ??
    []
  const titleFromArtifact = typeof artifactDeck?.title === "string" ? artifactDeck.title : undefined
  const theme = themeNameSchema.safeParse(raw.themeName ?? artifactDeck?.themeName)
  const meta = deckMetaSchema.safeParse(raw.meta ?? artifactDeck?.meta)
  const customTheme = customThemeSchema.safeParse(raw.customTheme ?? artifactDeck?.customTheme)

  return {
    id,
    title: raw.title ?? titleFromArtifact ?? "Yeni Sunum",
    subtitle: raw.subtitle ?? (typeof artifactDeck?.subtitle === "string" ? artifactDeck.subtitle : undefined),
    language: raw.language ?? (typeof artifactDeck?.language === "string" ? artifactDeck.language : "tr"),
    audience: raw.audience ?? (typeof artifactDeck?.audience === "string" ? artifactDeck.audience : undefined),
    tone: raw.tone ?? (typeof artifactDeck?.tone === "string" ? artifactDeck.tone : undefined),
    aspectRatio: "16:9",
    slides,
    themeName: theme.success ? theme.data : "Default",
    customTheme: customTheme.success ? customTheme.data : undefined,
    meta: meta.success ? meta.data : undefined,
  }
}

/** The editor for one existing presentation. New ones are made on the main screen, never here. */
export default function EditorClient({ docId, initialInspector }: { docId: string; initialInspector?: boolean }) {
  const { refreshPresentations, activeDeckRef } = usePresentations()
  const { data: session } = useSession()
  const userId = session?.user?.id ?? ""
  const layout = usePanelLayout(userId)
  // What the address asked for, until the user toggles the column themselves.
  useEffect(() => {
    requestPanel("inspector", initialInspector)
    return () => requestPanel("inspector", undefined)
  }, [initialInspector])
  // The columns share the width the editor has beside the application menu.
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!root) return
    const observer = new ResizeObserver(() => setPanelContainer(root.clientWidth))
    observer.observe(root)
    return () => {
      observer.disconnect()
      setPanelContainer(0)
    }
  }, [root])

  const [deck, setDeck] = useState<SlideDeck | null>(null)
  const [deckVersion, setDeckVersion] = useState<number>(1)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [activeSlideId, setActiveSlideId] = useState<string | null>(null)
  const flushRef = useRef<(() => Promise<boolean>) | null>(null)
  const [chatBusy, setChatBusy] = useState(false)

  const registerFlush = useCallback((flush: (() => Promise<boolean>) | null) => {
    flushRef.current = flush
  }, [])

  const insertImageRef = useRef<((url: string, altText: string) => void) | null>(null)
  const registerImageInsert = useCallback((insert: ((url: string, altText: string) => void) | null) => {
    insertImageRef.current = insert
  }, [])
  const [filesRevision, setFilesRevision] = useState(0)

  const hasSlides = useMemo(() => Boolean(deck?.slides.length), [deck])

  const applyDeck = useCallback((raw: SlideDeckResponse) => {
    const fixed = normalizeDeck(raw)
    if (!fixed || fixed.id !== docId) return false
    setDeck(fixed)
    setDeckVersion(typeof raw.version === "number" ? raw.version : 1)
    return true
  }, [docId])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`/api/documents/${encodeURIComponent(docId)}`, { cache: "no-store" })
        if (cancelled) return
        if (!res.ok) {
          setLoadError(res.status === 404 ? "Bu sunum bulunamadı." : await readApiError(res, "Sunum yüklenemedi."))
          return
        }
        if (!applyDeck(await res.json() as SlideDeckResponse)) setLoadError("Sunum yüklenemedi.")
      } catch {
        if (!cancelled) setLoadError("Sunum yüklenemedi. Bağlantınızı kontrol edin.")
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [applyDeck, docId])

  useEffect(() => {
    activeDeckRef.current = {
      id: docId,
      flush: async () => flushRef.current ? flushRef.current() : true,
      reload: async () => {
        const res = await fetch(`/api/documents/${encodeURIComponent(docId)}`, { cache: "no-store" })
        if (res.ok) applyDeck(await res.json() as SlideDeckResponse)
      },
    }
    return () => {
      activeDeckRef.current = null
    }
  }, [activeDeckRef, applyDeck, docId])

  if (loading) {
    return (
      <div className="flex h-full w-full items-center justify-center text-muted" role="status">
        Sunum yükleniyor...
      </div>
    )
  }

  if (loadError || !deck) {
    return (
      <div className="flex h-full w-full items-center justify-center p-6">
        <div className="ui-card max-w-md p-8 text-center">
          <p role="alert" className="text-sm text-ink">{loadError ?? "Sunum yüklenemedi."}</p>
          <div className="mt-4 flex justify-center gap-2">
            <Link href="/presentations" className="ui-btn ui-lg">Sunumlar</Link>
            <Link href="/new" className="ui-btn-primary ui-lg">Yeni sunum</Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div ref={setRoot} className={`flex h-full min-h-0 w-full ${hasSlides ? "max-md:flex-col max-md:overflow-y-auto" : ""}`}>
      <ChatWorkspace
        panel={{
          open: layout.panels.chat.open,
          width: layout.panels.chat.width,
          onToggle: () => setPanelOpen(userId, "chat", !layout.panels.chat.open),
        }}
        centered={!hasSlides}
        deckId={docId}
        ensureDeckId={async () => docId}
        getActiveSlideId={() => activeSlideId}
        beforeSend={async () => flushRef.current ? flushRef.current() : true}
        onBusyChange={setChatBusy}
        onInsertImage={hasSlides ? (url, altText) => insertImageRef.current?.(url, altText) : undefined}
        filesRevision={filesRevision}
        header={<ModeSwitch mode="advanced" deckId={docId} beforeLeave={async () => flushRef.current ? flushRef.current() : true} />}
        onGeneratedOrUpdated={async (raw: SlideDeckResponse | null, focusSlideId?: string) => {
          if (!raw) return
          if (focusSlideId) setActiveSlideId(focusSlideId)
          if (applyDeck(raw)) await refreshPresentations()
        }}
      />

      {hasSlides && layout.resizable && layout.panels.chat.open ? <PanelHandle userId={userId} id="chat" width={layout.panels.chat.width} /> : null}

      {hasSlides ? (
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden max-md:min-h-[100dvh] max-md:flex-none">
          <SlideWorkspace
            key={`${docId}:${deckVersion}`}
            deck={deck}
            deckId={docId}
            deckVersion={deckVersion}
            onSaved={refreshPresentations}
            initialActiveId={activeSlideId}
            onActiveChange={setActiveSlideId}
            registerFlush={registerFlush}
            registerImageInsert={registerImageInsert}
            onPictureUploaded={() => setFilesRevision((value) => value + 1)}
            locked={chatBusy}
            userId={userId}
          />
        </div>
      ) : null}
    </div>
  )
}
