"use client"

import { setSlideImage } from "@/lib/presentation/slideEdits"
import PictureUpload from "./PictureUpload"
import { useCallback, useEffect, useRef, useState } from "react"
import type { SlideDeck, Slide, DeckMeta, SlideTheme } from "@/types/slide"

import { SlideList } from "./SlideList"
import ActiveSlideEditor from "./ActiveSlideEditor"
import SlideToolbar from "./SlideToolbar"
import FormatToolbar from "./FormatToolbar"
import ThemePicker from "./ThemePicker"
import ActiveSlideView from "./ActiveSlideView"
import { useInspectorPreference } from "./useInspectorPreference"
import { useRailPreference } from "./useRailPreference"
import PaletteEditor from "@/components/theme/PaletteEditor"
import ColorField from "@/components/ui/ColorField"
import Popover from "@/components/ui/Popover"
import Select from "@/components/ui/Select"
import { LAYOUT_OPTIONS } from "@/lib/presentation/layouts"
import { selectedTextElements } from "@/lib/presentation/formatting"
import { usePdfWorkerStatus } from "@/components/export/usePdfWorkerStatus"
import { writeLastExport } from "@/lib/ui/preferences"
import { downloadPresentation } from "@/lib/api/export"

import { useCustomThemes } from "@/components/theme/useCustomThemes"
import { applyThemeChoice, deckThemeChoice, themeChoices } from "@/lib/theme/themeChoices"
import { readApiError } from "@/lib/api/clientError"
import { buildDocumentUpdatePayload, canonicalizeSlide } from "@/lib/presentation/canonical"
import { insertSlides, type InsertPosition } from "@/lib/presentation/insertSlides"
import { withoutPendingImages } from "@/lib/presentation/imagePolicy"
import { LIMITS } from "@/server/validation/limits"

function normalizeMeta(meta: unknown): DeckMeta {
  const record = typeof meta === "object" && meta !== null
    ? meta as Record<string, unknown>
    : {}
  // Choices from the creation form (language, style, …) must survive later edits.
  const kept = Object.fromEntries(Object.entries(record).filter(([, value]) => typeof value === "string")) as DeckMeta
  const topic = typeof record.topic === "string" ? record.topic : ""
  const audience = typeof record.audience === "string" ? record.audience : ""
  const tone = typeof record.tone === "string" ? record.tone : ""
  return { ...kept, topic, audience, tone }
}

/** The IDs the server gave to new items, by the client's temporary ones. */
function serverIds(sent: Slide[], saved: Slide[]) {
  const ids = new Map<string, string>()
  sent.forEach((slide, index) => {
    const persisted = saved[index]
    if (!persisted) return
    ids.set(slide.id, persisted.id)
    slide.elements?.forEach((element, position) => {
      const id = persisted.elements?.[position]?.id
      if (id) ids.set(element.id, id)
    })
  })
  return ids
}

/** After a save the server owns the IDs of new items; adopt them in the still-unsaved local copy. */
function adoptServerIds(local: SlideDeck, ids: Map<string, string>): SlideDeck {
  return {
    ...local,
    slides: local.slides.map((slide) => ({
      ...slide,
      id: ids.get(slide.id) ?? slide.id,
      ...(slide.elements
        ? { elements: slide.elements.map((element) => ({ ...element, id: ids.get(element.id) ?? element.id })) }
        : {}),
    })),
  }
}

export default function SlideWorkspace({
  deck,
  deckId,
  deckVersion,
  onSaved,
  initialActiveId,
  onActiveChange,
  registerFlush,
  locked = false,
  registerImageInsert,
  onPictureUploaded,
  inspectorRequest,
  onInspectorToggled,
}: {
  deck: SlideDeck | null
  deckId: string
  deckVersion: string | number
  onSaved?: () => void
  /** Slide to open, kept by the parent across chat updates. */
  initialActiveId?: string | null
  onActiveChange?: (slideId: string | null) => void
  /** Lets the parent wait for unsaved edits before another writer (chat) runs. */
  registerFlush?: (flush: (() => Promise<boolean>) | null) => void
  /** True while a chat command is changing this deck. */
  locked?: boolean
  /** Lets the chat put an uploaded picture on the open slide. */
  registerImageInsert?: (insert: ((url: string, altText: string) => void) | null) => void
  /** A picture was uploaded from the inspector; the file list elsewhere is stale. */
  onPictureUploaded?: () => void
  /** Opens or closes the inspector for this visit, without changing the saved choice. */
  inspectorRequest?: boolean
  onInspectorToggled?: () => void
}) {
  const [localDeck, setLocalDeck] = useState<SlideDeck | null>(null)

  const [activeId, setActiveId] = useState<string | null>(null)
  // Elements selected on the canvas; the last one is what the inspector shows.
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [previewTheme, setPreviewTheme] = useState<SlideTheme | null>(null)
  const { themes: customThemes, setThemes: setCustomThemes } = useCustomThemes()
  const rail = useRailPreference()
  const { open: preferredInspector, setOpen: setInspectorOpen } = useInspectorPreference()
  const inspectorOpen = inspectorRequest ?? preferredInspector
  const { status: pdfStatus, check: checkPdfWorker } = usePdfWorkerStatus()
  const [zoom, setZoom] = useState(1)
  const stageRef = useRef<HTMLDivElement>(null)
  const [toolsHost, setToolsHost] = useState<HTMLDivElement | null>(null)
  const [fitWidth, setFitWidth] = useState(0)
  const [showGrid, setShowGrid] = useState(false)
  const [snapToGrid, setSnapToGrid] = useState(true)
  const [currentVersion, setCurrentVersion] = useState(() => Number(deckVersion) || 1)

  const [isDirty, setIsDirty] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [hasConflict, setHasConflict] = useState(false)
  const editRevision = useRef(0)
  const saveInFlightRef = useRef<Promise<boolean> | null>(null)
  // Refs so that exports and flushes never act on the values of an older render.
  const dirtyRef = useRef(false)
  const versionRef = useRef(Number(deckVersion) || 1)
  const localDeckRef = useRef<SlideDeck | null>(null)
  const initialActiveRef = useRef(initialActiveId)
  const onActiveChangeRef = useRef(onActiveChange)
  const latestServerDeckRef = useRef<SlideDeck | null>(deck)

  // ✅ UNDO/REDO
  const isRestoringRef = useRef(false)
  const [pastLen, setPastLen] = useState<number>(0)
  const [futureLen, setFutureLen] = useState<number>(0)
  const [isUndoing, setIsUndoing] = useState(false)
  const [isRedoing, setIsRedoing] = useState(false)

  const saveTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    onActiveChangeRef.current = onActiveChange
    initialActiveRef.current = initialActiveId
  }, [initialActiveId, onActiveChange])

  useEffect(() => {
    dirtyRef.current = isDirty
    localDeckRef.current = localDeck
  }, [isDirty, localDeck])

  useEffect(() => {
    versionRef.current = currentVersion
  }, [currentVersion])

  useEffect(() => {
    if (activeId) onActiveChangeRef.current?.(activeId)
  }, [activeId])

  const hasSlides = Boolean(localDeck?.slides.length)
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    // "Fit" means the whole 16:9 slide is visible in both directions.
    const update = () => setFitWidth(Math.max(120, Math.min(stage.clientWidth - 32, (stage.clientHeight - 72) * 16 / 9)))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [hasSlides])

  const [isExportingPdf, setIsExportingPdf] = useState(false)
  const [isExportingPptx, setIsExportingPptx] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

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
    const localDeck = localDeckRef.current
    if (!localDeck || !deckId) return false
    const operation = (async () => {
      const revisionAtStart = editRevision.current
      let payload: ReturnType<typeof buildDocumentUpdatePayload>
      try {
        payload = buildDocumentUpdatePayload(localDeck, versionRef.current)
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : "Sunum doğrulanamadı.")
        return false
      }
      setIsSaving(true)
      setSaveError(null)
      setExportError(null)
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
        // Keeps a freshly added box selected once the server has named it.
        const ids = serverIds(payload.slides, data.slides)
        setSelectedIds((current) => current.map((id) => ids.get(id) ?? id))
        versionRef.current = data.version
        setCurrentVersion(data.version)
        setPastLen((previous) => typeof data.pastLen === "number" ? data.pastLen : previous)
        setFutureLen((previous) => typeof data.futureLen === "number" ? data.futureLen : previous)
        if (editRevision.current === revisionAtStart) {
          localDeckRef.current = data
          dirtyRef.current = false
          setLocalDeck(data)
          setIsDirty(false)
        } else {
          // New edits arrived during the save: keep them, with the server's IDs.
          setLocalDeck((current) => current ? adoptServerIds(current, ids) : current)
          setActiveId((current) => {
            const index = payload.slides.findIndex((slide) => slide.id === current)
            return data.slides[index]?.id ?? current
          })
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
  }, [deckId, onSaved])

  const flush = useCallback(async () => {
    if (saveTimeout.current) clearTimeout(saveTimeout.current)
    if (saveInFlightRef.current && !await saveInFlightRef.current) return false
    return dirtyRef.current ? saveDeck() : true
  }, [saveDeck])

  // Rebuilt after every render so it sees the open slide; the parent keeps one stable function.
  const insertImageRef = useRef<(url: string, altText: string) => void>(() => undefined)
  useEffect(() => {
    insertImageRef.current = (url, altText) => {
      if (locked || !localDeck) return
      const slide = localDeck.slides.find((item) => item.id === activeId) ?? localDeck.slides[0]
      const updated = slide ? setSlideImage(slide, url, altText, crypto.randomUUID()) : null
      if (!updated) return
      setLocalDeck((prev) => prev ? { ...prev, slides: prev.slides.map((item) => item.id === updated.id ? updated : item) } : prev)
      editRevision.current += 1
      setIsDirty(true)
    }
  })
  useEffect(() => {
    registerImageInsert?.((url, altText) => insertImageRef.current(url, altText))
    return () => registerImageInsert?.(null)
  }, [registerImageInsert])

  useEffect(() => {
    registerFlush?.(flush)
    return () => registerFlush?.(null)
  }, [flush, registerFlush])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      const nextDeck = deck
      if (!nextDeck) {
        setLocalDeck(null)
        setActiveId(null)
        setSelectedIds([])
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
      setActiveId(slides.find((slide) => slide.id === initialActiveRef.current)?.id ?? slides[0]?.id ?? null)
      setSelectedIds([])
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
    if (!localDeck || !isDirty || !deckId || locked || isRestoringRef.current) return

    if (saveTimeout.current) clearTimeout(saveTimeout.current)

    saveTimeout.current = setTimeout(async () => {
      await saveDeck()
    }, 700)

    return () => {
      if (saveTimeout.current) clearTimeout(saveTimeout.current)
    }
  }, [localDeck, isDirty, deckId, locked, saveDeck])

  useEffect(() => {
    const warnOnUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty) return
      event.preventDefault()
    }
    window.addEventListener("beforeunload", warnOnUnload)
    return () => window.removeEventListener("beforeunload", warnOnUnload)
  }, [isDirty])

  if (!localDeck) {
    return <div className="m-auto text-muted">Sunum yükleniyor…</div>
  }

  if (!Array.isArray(localDeck.slides) || localDeck.slides.length === 0) {
    return (
      <div className="flex h-full w-full flex-col bg-app">
        <div className="flex flex-1 items-center justify-center text-muted">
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

  /** A blank text slide at a place; the same insertion the chat commands use. */
  function addSlide(position: InsertPosition = { kind: "end" }) {
    const id = `client-new-${crypto.randomUUID()}`
    const slide = withoutPendingImages(canonicalizeSlide({
      id,
      type: "content",
      title: "Yeni Slayt",
      bullets: ["Yeni madde"],
      imagePrompt: "",
      layout: "text-image",
    }))

    setLocalDeck((prev) => {
      const inserted = prev ? insertSlides(prev.slides, position, [slide]) : null
      return prev && inserted ? { ...prev, slides: inserted.slides } : prev
    })
    setActiveId(id)
    setSelectedIds([])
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
    setSelectedIds([])
    editRevision.current += 1
    setIsDirty(true)
  }

  function deleteSlide() {
    setLocalDeck((prev) => {
      if (!prev || prev.slides.length === 1) return prev
      const slides = prev.slides.filter((s) => s.id !== activeId)
      setActiveId(slides[0]?.id ?? null)
      setSelectedIds([])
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
    if (!await flush()) return

    setIsUndoing(true)
    isRestoringRef.current = true
    try {
      const res = await fetch(`/api/documents/${deckId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "undo" }),
      })
      if (!res.ok) {
        setHasConflict(res.status === 409)
        setSaveError(await readApiError(res, "Geri alınamadı."))
        return
      }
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
    if (!await flush()) return

    setIsRedoing(true)
    isRestoringRef.current = true
    try {
      const res = await fetch(`/api/documents/${deckId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "redo" }),
      })
      if (!res.ok) {
        setHasConflict(res.status === 409)
        setSaveError(await readApiError(res, "İleri alınamadı."))
        return
      }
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

  async function exportFile(kind: "pdf" | "pptx", setBusy: (busy: boolean) => void) {
    if (!deckId || !localDeck) return
    try {
      setBusy(true)
      setExportError(null)
      // Never export a revision older than what is on screen.
      if (!await flush()) throw new Error("Sunum kaydedilemedi; dışa aktarma durduruldu.")
      await downloadPresentation({ id: deckId, title: localDeck.title, kind, version: versionRef.current })
      writeLastExport(window.localStorage, {
        deckId,
        title: localDeck.title,
        format: kind,
        at: new Date().toISOString(),
      })
    } catch (e) {
      if (kind === "pdf") void checkPdfWorker()
      setExportError(e instanceof Error ? e.message : `${kind.toUpperCase()} dışa aktarma başarısız oldu.`)
    } finally {
      setBusy(false)
    }
  }

  const saveStatus = hasConflict
    ? { label: "Çakışma var", tone: "bg-warning-soft text-warning" }
    : saveError
      ? { label: "Kaydetme hatası", tone: "bg-danger-soft text-danger" }
      : isSaving || isDirty
        ? { label: "Kaydediliyor…", tone: "bg-accent-soft text-accent-ink" }
        : { label: "Kaydedildi", tone: "bg-success-soft text-success" }

  const meta = localDeck.meta ?? {}
  const themeChoice = deckThemeChoice(localDeck)
  const canvasTheme = previewTheme ?? themeChoice.theme
  const selection = selectedIds.filter((id) => activeSlide?.elements?.some((element) => element.id === id))
  const primaryId = selection[selection.length - 1] ?? null
  const formatting = Boolean(activeSlide && selectedTextElements(activeSlide.elements ?? [], selection).length)

  function selectElement(id: string | null, additive?: boolean) {
    setSelectedIds((current) => {
      if (!id) return []
      if (!additive) return [id]
      return current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    })
  }

  function changeTheme(next: (deck: SlideDeck) => SlideDeck) {
    setLocalDeck((prev) => (prev ? next(prev) : prev))
    setPreviewTheme(null)
    editRevision.current += 1
    setIsDirty(true)
  }

  return (
    <div className="flex h-full w-full min-w-0 flex-col bg-app text-ink">
      <SlideToolbar
        onAdd={() => addSlide()}
        onDuplicate={duplicateSlide}
        onDelete={deleteSlide}
        onMoveUp={() => moveSlide("up")}
        onMoveDown={() => moveSlide("down")}
        onSave={() => void saveDeck()}
        onRegenerateText={() => regenerate("text")}
        onRegenerateImage={() => regenerate("imagePrompt")}
        onExportPdf={() => void exportFile("pdf", setIsExportingPdf)}
        onExportPptx={() => void exportFile("pptx", setIsExportingPptx)}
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
        pdfStatus={pdfStatus}
        onRecheckPdf={() => void checkPdfWorker()}
        onToggleInspector={() => {
          setInspectorOpen(!inspectorOpen)
          onInspectorToggled?.()
        }}
        inspectorOpen={inspectorOpen}
        zoom={zoom}
        onZoomChange={setZoom}
        showGrid={showGrid}
        onToggleGrid={() => setShowGrid((value) => !value)}
        snapToGrid={snapToGrid}
        onToggleSnap={() => setSnapToGrid((value) => !value)}
        onToggleRail={rail.toggle}
        railOpen={rail.open}
        status={
          <span role="status" className="flex flex-wrap items-center gap-2 px-1">
            <span className={`rounded-full px-2.5 py-0.5 font-semibold ${saveStatus.tone}`}>{saveStatus.label}</span>
            {saveError ? <span className="text-danger">{saveError}</span> : null}
            {exportError ? <span className="text-danger">{exportError}</span> : null}
            {locked ? <span className="text-muted">Sohbet komutu uygulanıyor…</span> : null}
            {hasConflict ? (
              <button type="button" className="ui-btn-primary" onClick={() => location.reload()}>
                En güncel sürümü yükle
              </button>
            ) : null}
          </span>
        }
        formatTools={formatting && activeSlide ? (
          <FormatToolbar
            slide={activeSlide}
            theme={canvasTheme}
            selectedIds={selection}
            onChange={updateSlide}
            onClear={() => setSelectedIds([])}
          />
        ) : undefined}
        themeControl={
          <ThemePicker
            choices={themeChoices(customThemes)}
            value={themeChoice}
            // Picking the same user theme again applies its latest saved version.
            onChange={(choice) => changeTheme((current) => applyThemeChoice(current, choice.key, customThemes))}
            onClose={() => setPreviewTheme(null)}
            panel={
              <PaletteEditor
                label={themeChoice.label}
                theme={themeChoice.theme}
                applied={localDeck.customTheme}
                library={customThemes}
                onPreview={setPreviewTheme}
                onSaved={(theme, themes) => {
                  setCustomThemes(themes)
                  changeTheme((current) => ({ ...current, customTheme: theme }))
                }}
                onReset={() => changeTheme((current) => applyThemeChoice(current, "Default", customThemes))}
              />
            }
          />
        }
        slideControls={activeSlide ? (
          <>
            <Select
              aria-label="Slayt düzeni"
              className="!w-32"
              value={activeSlide.layout ?? "text-image"}
              options={LAYOUT_OPTIONS}
              onChange={(value) => {
                const layout = LAYOUT_OPTIONS.find((option) => option.value === value)?.value
                if (!layout) return
                updateSlide(canonicalizeSlide({ ...activeSlide, layout, elements: undefined }))
                setSelectedIds([])
              }}
            />
            <Popover label="Slayt arka planı" trigger={<><span aria-hidden="true" className="h-3 w-3 rounded-full ring-1 ring-line-strong" style={{ background: activeSlide.background?.color ?? canvasTheme.tokens.canvasBackground }} />Arka plan</>}>
              <div className="space-y-2">
                  <ColorField
                    label="Slayt arka planı"
                    value={activeSlide.background?.color ?? canvasTheme.tokens.canvasBackground}
                    onChange={(color) => updateSlide({ ...activeSlide, background: { ...activeSlide.background, color } })}
                  />
                  <button type="button" className="ui-btn w-full" onClick={() => updateSlide({ ...activeSlide, background: undefined })}>Temanın rengini kullan</button>
              </div>
            </Popover>
          </>
        ) : null}
      />

      {/* Columns, left to right: inspector, thumbnails, canvas. The chat sits to their left. */}
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {inspectorOpen ? <aside aria-label="Inspector" className="flex min-h-0 w-[300px] shrink-0 flex-col overflow-y-auto border-r border-line bg-surface">
          <div className="flex items-start justify-between gap-2 border-b border-line px-5 py-4">
            <div>
              <div className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Inspector</div>
              <div className="mt-1 text-sm font-semibold text-ink">Gelişmiş ayarlar</div>
            </div>
            <button type="button" className="ui-btn" aria-label="Inspector panelini kapat" onClick={() => { setInspectorOpen(false); onInspectorToggled?.() }}>✕</button>
          </div>
          {activeSlide ? (
            <ActiveSlideEditor
              slide={activeSlide}
              selectedElementId={primaryId}
              onSelectElement={selectElement}
              onChange={updateSlide}
              onRegenerateText={() => regenerate("text")}
              onRegenerateImagePrompt={() => regenerate("imagePrompt")}
            />
          ) : null}
          {activeSlide ? (
            <div className="border-t border-line p-5">
              <PictureUpload
                deckId={deckId}
                disabled={locked}
                onUploaded={(url, altText) => {
                  // The slide that is open when the upload ends receives the picture.
                  insertImageRef.current(url, altText)
                  onPictureUploaded?.()
                }}
              />
            </div>
          ) : null}
          <div className="space-y-3 border-t border-line p-5">
            <div className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Sunum bilgileri</div>
            {([["topic", "Konu", "Örn: Yapay zeka ile eğitim"], ["audience", "Hedef kitle", "Örn: Üniversite öğrencileri"], ["tone", "Ton", "Örn: Kurumsal, net"]] as const).map(([key, label, placeholder]) => (
              <label key={key} className="block text-xs text-muted">
                {label}
                <input
                  value={meta[key] ?? ""}
                  onChange={(e) => updateMeta({ [key]: e.target.value })}
                  className="mt-1 w-full rounded border border-line bg-subtle px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                  placeholder={placeholder}
                />
              </label>
            ))}
          </div>
        </aside> : null}

        {rail.open ? (
          <SlideList
            slides={localDeck.slides}
            activeId={activeId ?? localDeck.slides[0]?.id ?? ""}
            theme={canvasTheme}
            onSelect={setActiveId}
            onInsert={!locked && localDeck.slides.length < LIMITS.slideCount ? addSlide : undefined}
            onReorder={(slides) => {
              setLocalDeck((prev) => (prev ? { ...prev, slides } : prev))
              editRevision.current += 1
              setIsDirty(true)
            }}
          />
        ) : null}

        <div ref={stageRef} aria-label="Slayt alanı" className="min-h-0 min-w-0 flex-1 overflow-auto bg-app">
          <div
            className={`mx-auto my-4 flex flex-col ${locked ? "pointer-events-none opacity-70" : ""}`}
            style={{ width: fitWidth ? fitWidth * zoom : "100%" }}
          >
            <div className="mb-3 flex w-full items-center justify-between gap-3 text-xs text-muted">
              <span className="shrink-0 font-medium">Slayt {Math.max(1, localDeck.slides.findIndex((slide) => slide.id === activeSlide?.id) + 1)} / {localDeck.slides.length}</span>
              <span className="truncate">Metni düzenlemek için çift tıklayın · 16:9 · {themeChoice.label}</span>
            </div>
            <div className="aspect-video w-full overflow-hidden rounded-xl shadow-app ring-1 ring-line-strong">
              {activeSlide ? (
                <ActiveSlideView
                  slide={activeSlide}
                  theme={canvasTheme}
                  selectedIds={selection}
                  onSelectElement={selectElement}
                  onChange={updateSlide}
                  showGrid={showGrid}
                  snapToGrid={snapToGrid}
                  generateImages={!locked}
                  toolsHost={toolsHost}
                />
              ) : (
                <div className="flex h-full items-center justify-center text-muted">Slayt seçilmedi</div>
              )}
            </div>
            {/* The tools of the selected picture. */}
            <div ref={setToolsHost} />
          </div>
        </div>
      </div>
    </div>
  )
}
