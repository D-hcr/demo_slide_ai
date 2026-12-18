// /home/hacer/Desktop/slied_project/slide-ai/components/slides/SlideWorkspace.tsx
"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { SlideDeck, Slide, DeckMeta } from "@/types/slide"

import { SlideList } from "./SlideList"
import ActiveSlideEditor from "./ActiveSlideEditor"
import SlideToolbar from "./SlideToolbar"
import ActiveSlideView from "./ActiveSlideView"

import { slideThemes, getThemeByName } from "@/lib/slideThemes"
import { readApiError } from "@/lib/api/clientError"
import { buildDocumentUpdatePayload, canonicalizeSlide } from "@/lib/presentation/canonical"

function normalizeMeta(meta: unknown): DeckMeta {
  const record = typeof meta === "object" && meta !== null
    ? meta as Record<string, unknown>
    : {}
  const topic = typeof record.topic === "string" ? record.topic : ""
  const audience = typeof record.audience === "string" ? record.audience : ""
  const tone = typeof record.tone === "string" ? record.tone : ""
  return { topic, audience, tone }
}

function safeFilename(name: string) {
  const base = (name || "sunum").trim()
  const cleaned = base.replace(/[\/\\:*?"<>|]+/g, "-")
  return cleaned.slice(0, 120) || "sunum"
}

async function downloadFile(args: {
  url: string
  filename: string
  mimeFallback?: string
}) {
  const res = await fetch(args.url, { method: "GET", cache: "no-store" })

  // API bazen JSON error döndürüyor olabilir
  if (!res.ok) {
    throw new Error(await readApiError(res, "Export failed"))
  }

  const blob = await res.blob()
  const mime = blob.type || args.mimeFallback || "application/octet-stream"
  const finalBlob = blob.type ? blob : new Blob([blob], { type: mime })

  const href = URL.createObjectURL(finalBlob)
  try {
    const a = document.createElement("a")
    a.href = href
    a.download = args.filename
    document.body.appendChild(a)
    a.click()
    a.remove()
  } finally {
    URL.revokeObjectURL(href)
  }
}

export default function SlideWorkspace({
  deck,
  deckId,
  deckVersion,
  onSaved,
}: {
  deck: SlideDeck | null
  deckId: string
  deckVersion: string | number
  onSaved?: () => void
}) {
  const [localDeck, setLocalDeck] = useState<SlideDeck | null>(null)

  const [activeId, setActiveId] = useState<string | null>(null)
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null)
  const [activeTheme, setActiveTheme] = useState(slideThemes[0])
  const [currentVersion, setCurrentVersion] = useState(() => Number(deckVersion) || 1)

  const [isDirty, setIsDirty] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [hasConflict, setHasConflict] = useState(false)
  const editRevision = useRef(0)
  const saveInFlightRef = useRef<Promise<boolean> | null>(null)
  const latestServerDeckRef = useRef<SlideDeck | null>(deck)

  // ✅ UNDO/REDO
  const isRestoringRef = useRef(false)
  const [pastLen, setPastLen] = useState<number>(0)
  const [futureLen, setFutureLen] = useState<number>(0)
  const [isUndoing, setIsUndoing] = useState(false)
  const [isRedoing, setIsRedoing] = useState(false)

  const saveTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [isExportingPdf, setIsExportingPdf] = useState(false)
  const [isExportingPptx, setIsExportingPptx] = useState(false)

  const refreshStacks = useCallback(async () => {
    if (!deckId) return
    try {
      const res = await fetch(`/api/documents/${deckId}`, { cache: "no-store" })
      if (!res.ok) return
      const data = await res.json()
      setPastLen(typeof data?.pastLen === "number" ? data.pastLen : 0)
      setFutureLen(typeof data?.futureLen === "number" ? data.futureLen : 0)
    } catch {
      // ignore
    }
  }, [deckId])

  const saveDeck = useCallback(async (): Promise<boolean> => {
    if (saveInFlightRef.current) return saveInFlightRef.current
    if (!localDeck || !deckId) return false
    const operation = (async () => {
      const revisionAtStart = editRevision.current
      let payload: ReturnType<typeof buildDocumentUpdatePayload>
      try {
        payload = buildDocumentUpdatePayload(localDeck, currentVersion)
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : "Sunum doğrulanamadı.")
        return false
      }
      setIsSaving(true)
      setSaveError(null)
      setHasConflict(false)
      try {
        const res = await fetch(`/api/documents/${deckId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
        if (!res.ok) {
          const message = await readApiError(res, "Sunum kaydedilemedi.")
          setSaveError(message)
          setHasConflict(res.status === 409)
          return false
        }
        const data = await res.json() as SlideDeck & {
          version: number
          pastLen: number
          futureLen: number
        }
        latestServerDeckRef.current = data
        setCurrentVersion(data.version)
        setPastLen(typeof data.pastLen === "number" ? data.pastLen : pastLen)
        setFutureLen(typeof data.futureLen === "number" ? data.futureLen : futureLen)
        if (editRevision.current === revisionAtStart) {
          setLocalDeck(data)
          setIsDirty(false)
        }
        onSaved?.()
        return true
      } catch {
        setSaveError("Sunum kaydedilemedi. Bağlantınızı kontrol edip yeniden deneyin.")
        return false
      } finally {
        setIsSaving(false)
      }
    })()
    saveInFlightRef.current = operation
    try {
      return await operation
    } finally {
      if (saveInFlightRef.current === operation) saveInFlightRef.current = null
    }
  }, [currentVersion, deckId, futureLen, localDeck, onSaved, pastLen])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      const nextDeck = deck
      if (!nextDeck) {
        setLocalDeck(null)
        setActiveId(null)
        setSelectedElementId(null)
        setIsDirty(false)
        setPastLen(0)
        setFutureLen(0)
        return
      }
      const slides: Slide[] = Array.isArray(nextDeck.slides) ? nextDeck.slides : []
      setLocalDeck({
        ...nextDeck,
        meta: normalizeMeta(nextDeck.meta),
        slides: slides.map((slide) => ({ ...slide })),
      })
      latestServerDeckRef.current = nextDeck
      setActiveId(slides[0]?.id ?? null)
      setSelectedElementId(null)
      setActiveTheme(getThemeByName(nextDeck.themeName))
      setCurrentVersion(Number(deckVersion) || 1)
      setIsDirty(false)
      setSaveError(null)
      setHasConflict(false)
      void refreshStacks()
    })
    return () => {
      cancelled = true
    }
  }, [deck, deckId, deckVersion, refreshStacks])

  useEffect(() => {
    if (!localDeck || !isDirty || !deckId || isRestoringRef.current) return

    if (saveTimeout.current) clearTimeout(saveTimeout.current)

    saveTimeout.current = setTimeout(async () => {
      await saveDeck()
    }, 700)

    return () => {
      if (saveTimeout.current) clearTimeout(saveTimeout.current)
    }
  }, [localDeck, isDirty, deckId, saveDeck])

  useEffect(() => {
    const warnOnUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty) return
      event.preventDefault()
    }
    window.addEventListener("beforeunload", warnOnUnload)
    return () => window.removeEventListener("beforeunload", warnOnUnload)
  }, [isDirty])

  if (!localDeck) {
    return <div className="m-auto text-zinc-500">Sunum yükleniyor…</div>
  }

  if (!Array.isArray(localDeck.slides) || localDeck.slides.length === 0) {
    return (
      <div className="flex h-full w-full flex-col bg-zinc-900">
        <div className="flex flex-1 items-center justify-center text-zinc-300">
          Henüz slayt yok. Soldaki sohbetten sunum oluştur.
        </div>
      </div>
    )
  }

  const activeSlide = (() => {
    const found = localDeck.slides.find((s) => s.id === activeId)
    return found ?? localDeck.slides[0] ?? null
  })()

  function updateSlide(updated: Slide, opts?: { silent?: boolean }) {
    setLocalDeck((prev) =>
      prev ? { ...prev, slides: prev.slides.map((s) => (s.id === updated.id ? { ...updated } : s)) } : prev
    )
    if (!opts?.silent) {
      editRevision.current += 1
      setIsDirty(true)
    }
  }

  function updateMeta(patch: Partial<DeckMeta>) {
    setLocalDeck((prev) =>
      prev
        ? {
            ...prev,
            meta: {
              ...(prev.meta ?? {}),
              ...patch,
            },
          }
        : prev
    )
    editRevision.current += 1
    setIsDirty(true)
  }

  function addSlide() {
    const id = `client-new-${crypto.randomUUID()}`
    const slide = canonicalizeSlide({
      id,
      type: "content",
      title: "Yeni Slayt",
      bullets: ["Yeni madde"],
      imagePrompt: "",
      layout: "text-image",
    })

    setLocalDeck((prev) => (prev ? { ...prev, slides: [...prev.slides, slide] } : prev))
    setActiveId(id)
    setSelectedElementId(null)
    editRevision.current += 1
    setIsDirty(true)
  }

  function duplicateSlide() {
    if (!activeSlide) return
    const id = `client-new-${crypto.randomUUID()}`
    const duplicate = canonicalizeSlide({
      ...structuredClone(activeSlide),
      id,
      title: `${activeSlide.title} — Kopya`,
      elements: (activeSlide.elements ?? []).map((element) => ({
        ...element,
        id: `client-new-${crypto.randomUUID()}`,
      })),
    })
    setLocalDeck((previous) => {
      if (!previous) return previous
      const index = previous.slides.findIndex((slide) => slide.id === activeSlide.id)
      const slides = [...previous.slides]
      slides.splice(index + 1, 0, duplicate)
      return { ...previous, slides }
    })
    setActiveId(id)
    setSelectedElementId(null)
    editRevision.current += 1
    setIsDirty(true)
  }

  function deleteSlide() {
    setLocalDeck((prev) => {
      if (!prev || prev.slides.length === 1) return prev
      const slides = prev.slides.filter((s) => s.id !== activeId)
      setActiveId(slides[0]?.id ?? null)
      setSelectedElementId(null)
      return { ...prev, slides }
    })
    editRevision.current += 1
    setIsDirty(true)
  }

  function moveSlide(dir: "up" | "down") {
    setLocalDeck((prev) => {
      if (!prev) return prev
      const i = prev.slides.findIndex((s) => s.id === activeId)
      const j = dir === "up" ? i - 1 : i + 1
      if (i < 0 || j < 0 || j >= prev.slides.length) return prev
      const slides = [...prev.slides]
      ;[slides[i], slides[j]] = [slides[j], slides[i]]
      return { ...prev, slides }
    })
    editRevision.current += 1
    setIsDirty(true)
  }

  async function regenerate(mode: "text" | "imagePrompt") {
    if (!activeSlide || !deckId || !localDeck) return
    const activeIndex = localDeck.slides.findIndex((slide) => slide.id === activeSlide.id)
    if (isDirty && !await saveDeck()) return
    const persistedSlideId = latestServerDeckRef.current?.slides[activeIndex]?.id ?? activeSlide.id
    const revisionAtStart = editRevision.current
    try {
      setSaveError(null)
      const res = await fetch("/api/slides/regenerate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: deckId, slideId: persistedSlideId, mode }),
      })
      if (!res.ok) {
        setHasConflict(res.status === 409)
        setSaveError(await readApiError(res, "Slayt yenilenemedi."))
        return
      }
      const data = await res.json() as {
        slide: Slide
        version: number
        pastLen: number
        futureLen: number
      }
      if (editRevision.current !== revisionAtStart) {
        setHasConflict(true)
        setSaveError("AI yenileme sırasında yerel değişiklik yapıldı. Veri kaybını önlemek için en güncel sürümü yükleyin.")
        return
      }
      updateSlide(data.slide, { silent: true })
      if (latestServerDeckRef.current) {
        latestServerDeckRef.current = {
          ...latestServerDeckRef.current,
          slides: latestServerDeckRef.current.slides.map((slide) => slide.id === data.slide.id ? data.slide : slide),
        }
      }
      setCurrentVersion(data.version)
      setPastLen(data.pastLen)
      setFutureLen(data.futureLen)
      setIsDirty(false)
      onSaved?.()
    } catch {
      setSaveError("Slayt yenilenemedi. Bağlantınızı kontrol edip yeniden deneyin.")
    }
  }

  async function undo() {
    if (!deckId || pastLen <= 0 || isUndoing) return

    setIsUndoing(true)
    isRestoringRef.current = true
    try {
      const res = await fetch(`/api/documents/${deckId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "undo" }),
      })
      if (!res.ok) return
      const data = await res.json()

      const nextDeck = data?.deck as SlideDeck | null
      if (nextDeck?.slides?.length) {
        setLocalDeck({
          ...nextDeck,
          meta: normalizeMeta(nextDeck.meta),
          slides: nextDeck.slides.map((s) => ({ ...s })),
        })
        const stillExists = nextDeck.slides.some((s) => s.id === activeId)
        setActiveId(stillExists ? activeId : nextDeck.slides[0]?.id ?? null)
        setActiveTheme(getThemeByName(nextDeck.themeName))
        setCurrentVersion(typeof data?.version === "number" ? data.version : currentVersion)
        setIsDirty(false)
      }

      setPastLen(typeof data?.pastLen === "number" ? data.pastLen : 0)
      setFutureLen(typeof data?.futureLen === "number" ? data.futureLen : 0)
    } finally {
      isRestoringRef.current = false
      setIsUndoing(false)
    }
  }

  async function redo() {
    if (!deckId || futureLen <= 0 || isRedoing) return

    setIsRedoing(true)
    isRestoringRef.current = true
    try {
      const res = await fetch(`/api/documents/${deckId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "redo" }),
      })
      if (!res.ok) return
      const data = await res.json()

      const nextDeck = data?.deck as SlideDeck | null
      if (nextDeck?.slides?.length) {
        setLocalDeck({
          ...nextDeck,
          meta: normalizeMeta(nextDeck.meta),
          slides: nextDeck.slides.map((s) => ({ ...s })),
        })
        const stillExists = nextDeck.slides.some((s) => s.id === activeId)
        setActiveId(stillExists ? activeId : nextDeck.slides[0]?.id ?? null)
        setActiveTheme(getThemeByName(nextDeck.themeName))
        setCurrentVersion(typeof data?.version === "number" ? data.version : currentVersion)
        setIsDirty(false)
      }

      setPastLen(typeof data?.pastLen === "number" ? data.pastLen : 0)
      setFutureLen(typeof data?.futureLen === "number" ? data.futureLen : 0)
    } finally {
      isRestoringRef.current = false
      setIsRedoing(false)
    }
  }

  async function exportPdf() {
    if (!deckId || !localDeck) return
    try {
      setIsExportingPdf(true)

      if (isDirty) {
        if (!await saveDeck()) throw new Error("Sunum kaydedilemedi; dışa aktarma durduruldu.")
        await refreshStacks()
      }

      const filename = `${safeFilename(localDeck.title)}.pdf`
      await downloadFile({
        url: `/api/documents/${deckId}/export/pdf`,
        filename,
        mimeFallback: "application/pdf",
      })
    } catch (e) {
      console.error(e)
    } finally {
      setIsExportingPdf(false)
    }
  }


  async function exportPptx() {
    if (!deckId || !localDeck) return
    try {
      setIsExportingPptx(true)
      if (isDirty) {
        if (!await saveDeck()) throw new Error("Sunum kaydedilemedi; dışa aktarma durduruldu.")
        await refreshStacks()
      }

      const filename = `${safeFilename(localDeck.title)}.pptx`
      await downloadFile({
        url: `/api/documents/${deckId}/export/pptx`,
        filename,
        mimeFallback:
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      })
    } catch (e) {
      console.error(e)
    } finally {
      setIsExportingPptx(false)
    }
  }

  const meta = localDeck.meta ?? {}

  return (
    <div className="flex h-full w-full flex-col bg-zinc-900">
      <SlideToolbar
        onAdd={addSlide}
        onDuplicate={duplicateSlide}
        onDelete={deleteSlide}
        onMoveUp={() => moveSlide("up")}
        onMoveDown={() => moveSlide("down")}
        onSave={() => void saveDeck()}
        onRegenerateText={() => regenerate("text")}
        onRegenerateImage={() => regenerate("imagePrompt")}
        onExportPdf={exportPdf}
        onExportPptx={exportPptx}
        isExportingPdf={isExportingPdf}
        isExportingPptx={isExportingPptx}
        onUndo={undo}
        onRedo={redo}
        canUndo={pastLen > 0}
        canRedo={futureLen > 0}
        isUndoing={isUndoing}
        isRedoing={isRedoing}
        isSaving={isSaving}
        isDirty={isDirty}
        deckId={deckId}
      />

      <div className="flex min-h-8 items-center gap-3 border-b border-zinc-800 px-4 py-2 text-xs">
        <span className={saveError ? "text-red-300" : isDirty ? "text-amber-300" : "text-emerald-300"}>
          {saveError ?? (isSaving ? "Kaydediliyor…" : isDirty ? "Kaydedilmemiş değişiklikler" : "Tüm değişiklikler kaydedildi")}
        </span>
        {hasConflict ? (
          <button className="rounded bg-amber-500 px-3 py-1 font-semibold text-black" onClick={() => location.reload()}>
            En güncel sürümü yükle
          </button>
        ) : null}
      </div>

      {/* ✅ META + THEME BAR */}
      <div className="px-4 py-3 border-b border-zinc-800 space-y-2">
        <div className="flex items-center gap-3">
          <div className="text-xs text-zinc-400 w-14">Theme</div>
          <select
            className="bg-zinc-800 text-white px-3 py-1 rounded"
            value={activeTheme.name}
            onChange={(e) => {
              const theme = getThemeByName(e.target.value)
              setActiveTheme(theme)
              setLocalDeck((prev) => (prev ? { ...prev, themeName: theme.name } : prev))
              editRevision.current += 1
              setIsDirty(true)
            }}
          >
            {slideThemes.map((t) => (
              <option key={t.name} value={t.name}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <div className="text-[11px] text-zinc-400 mb-1">Topic</div>
            <input
              value={meta.topic ?? ""}
              onChange={(e) => updateMeta({ topic: e.target.value })}
              className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-white border border-zinc-700 focus:outline-none focus:border-zinc-500"
              placeholder="Örn: Yapay zeka ile eğitim"
            />
          </div>
          <div>
            <div className="text-[11px] text-zinc-400 mb-1">Audience</div>
            <input
              value={meta.audience ?? ""}
              onChange={(e) => updateMeta({ audience: e.target.value })}
              className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-white border border-zinc-700 focus:outline-none focus:border-zinc-500"
              placeholder="Örn: Üniversite öğrencileri"
            />
          </div>
          <div>
            <div className="text-[11px] text-zinc-400 mb-1">Tone</div>
            <input
              value={meta.tone ?? ""}
              onChange={(e) => updateMeta({ tone: e.target.value })}
              className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-white border border-zinc-700 focus:outline-none focus:border-zinc-500"
              placeholder="Örn: Kurumsal, net, ikna edici"
            />
          </div>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <SlideList
          slides={localDeck.slides}
          activeId={activeId ?? localDeck.slides[0]?.id ?? ""}
          themeName={localDeck.themeName}
          onSelect={setActiveId}
          onReorder={(slides) => {
            setLocalDeck((prev) => (prev ? { ...prev, slides } : prev))
            editRevision.current += 1
            setIsDirty(true)
          }}
        />

        <div className="flex flex-1 flex-col items-center overflow-auto bg-zinc-800">
          <div className="my-10 aspect-video w-full max-w-5xl rounded-xl bg-white shadow-2xl">
            {activeSlide ? (
              <ActiveSlideView
                slide={activeSlide}
                theme={activeTheme}
                selectedElementId={selectedElementId}
                onSelectElement={setSelectedElementId}
                onChange={updateSlide}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-zinc-400">Slide seçilmedi</div>
            )}
          </div>

          <div className="w-full max-w-5xl px-6 pb-10">
            {activeSlide ? (
              <ActiveSlideEditor
                slide={activeSlide}
                selectedElementId={selectedElementId}
                onSelectElement={setSelectedElementId}
                onChange={updateSlide}
                onRegenerateText={() => regenerate("text")}
                onRegenerateImagePrompt={() => regenerate("imagePrompt")}
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
