"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import type { Session } from "next-auth"
import type { SlideDeck, SlideDeckResponse } from "@/types/slide"
import { deckMetaSchema, slideSchema, themeNameSchema } from "@/server/validation/schemas"

import ChatWorkspace from "@/components/chat/ChatWorkspace"
import SlideWorkspace from "@/components/slides/SlideWorkspace"
import LoginScreen from "@/components/auth/LoginScreen"
import { usePresentations } from "@/components/layout/presentations-context"
import { createDocument } from "@/lib/api"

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
    meta: meta.success ? meta.data : undefined,
  }
}

export default function HomeClient({ session }: { session: Session | null }) {
  const router = useRouter()
  const sp = useSearchParams()
  const docParam = sp.get("doc")

  const { refreshPresentations } = usePresentations()

  const [deckId, setDeckId] = useState<string | null>(null)
  const [deck, setDeck] = useState<SlideDeck | null>(null)
  const [deckVersion, setDeckVersion] = useState<number>(1)

  const [loading, setLoading] = useState(() => session !== null)

  const lastLoadedDeckIdRef = useRef<string | null>(null)

  const hasSlides = useMemo(() => {
    return !!deckId && !!deck && Array.isArray(deck.slides) && deck.slides.length > 0
  }, [deckId, deck])

  async function loadDeckById(id: string) {
    if (lastLoadedDeckIdRef.current === id && deckId === id && deck) return

    const res = await fetch(`/api/documents/${id}`, { cache: "no-store" })
    if (!res.ok) return

    const raw: SlideDeckResponse = await res.json()
    const fixed = normalizeDeck(raw)
    if (!fixed) return

    lastLoadedDeckIdRef.current = fixed.id
    setDeck(fixed)
    setDeckId(fixed.id)
    setDeckVersion(typeof raw.version === "number" ? raw.version : 1)
  }

  async function loadLatestDeck() {
    const res = await fetch("/api/documents/latest", { cache: "no-store" })
    if (!res.ok) return

    const raw: SlideDeckResponse | null = await res.json()
    if (!raw) return

    const fixed = normalizeDeck(raw)
    if (!fixed) return

    if (lastLoadedDeckIdRef.current === fixed.id && deckId === fixed.id && deck) return

    lastLoadedDeckIdRef.current = fixed.id
    setDeck(fixed)
    setDeckId(fixed.id)
    setDeckVersion(typeof raw.version === "number" ? raw.version : 1)
  }

  // ✅ Chat ilk mesajda deck yoksa otomatik oluşturacak fonksiyon
  async function ensureDeckId(): Promise<string> {
    if (deckId) return deckId

    const raw: SlideDeckResponse = await createDocument()
    const fixed = normalizeDeck(raw)
    if (!fixed) throw new Error("Invalid created document")

    // Sidebar listesi anında güncellensin
    await refreshPresentations()

    lastLoadedDeckIdRef.current = fixed.id
    setDeckId(fixed.id)
    setDeck({
      ...fixed,
      slides: fixed.slides ?? [],
      title: fixed.title ?? "Yeni Sunum",
      meta: fixed.meta ?? {},
    })
    setDeckVersion(typeof raw.version === "number" ? raw.version : 1)

    // ✅ URL’ye yaz ki About/Profile’dan dönünce aynı deck açılsın
    router.replace(`/?doc=${encodeURIComponent(fixed.id)}`)
    return fixed.id
  }

  useEffect(() => {
    if (!session) {
      return
    }

    ;(async () => {
      try {
        // ✅ doc query varsa onu yükle, yoksa latest
        if (docParam) await loadDeckById(docParam)
        else await loadLatestDeck()
      } finally {
        setLoading(false)
      }
    })()
    // docParam değişince deck değişsin
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, docParam])

  if (!session) {
    return (
      <div className="h-screen bg-zinc-950 text-zinc-100 flex">
        <LoginScreen />
      </div>
    )
  }

  // ✅ Full-screen loading yerine içerikte yumuşak loading (flash azalır)
  if (loading) {
    return (
      <div className="h-full w-full flex items-center justify-center text-zinc-400">
        Sunum yükleniyor...
      </div>
    )
  }

  return (
    <div className="flex w-full h-full">
      <ChatWorkspace
        centered={!hasSlides}
        deckId={deckId}
        ensureDeckId={ensureDeckId}
        onGeneratedOrUpdated={async (raw: SlideDeckResponse | null) => {
          if (!raw) return

          const fixed = normalizeDeck(raw)
          if (!fixed) return

          lastLoadedDeckIdRef.current = fixed.id
          setDeck(fixed)
          setDeckId(fixed.id)
          setDeckVersion(typeof raw.version === "number" ? raw.version : 1)

          await refreshPresentations()
          router.replace(`/?doc=${encodeURIComponent(fixed.id)}`)
        }}
      />

      {hasSlides && deck && deckId ? (
        <div className="flex-1 opacity-100 transition-all duration-700 ease-in-out overflow-hidden">
          <SlideWorkspace
            key={`${deckId}:${deckVersion}`}
            deck={deck}
            deckId={deckId}
            deckVersion={deckVersion}
            onSaved={refreshPresentations}
          />
        </div>
      ) : null}
    </div>
  )
}
