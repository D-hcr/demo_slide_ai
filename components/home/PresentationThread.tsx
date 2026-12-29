"use client"

/** After creation: what can be done with the presentation, and the chat about it. */
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import ChatWorkspace from "@/components/chat/ChatWorkspace"
import ModeSwitch from "@/components/layout/ModeSwitch"
import { usePresentations } from "@/components/layout/presentations-context"
import { editorPath, NEW_PRESENTATION_HREF } from "@/components/sidebar/navigation"
import { readApiError } from "@/lib/api/clientError"
import { downloadPresentation, type ExportKind } from "@/lib/api/export"

export default function PresentationThread({ deckId }: { deckId: string }) {
  const { refreshPresentations } = usePresentations()
  const [title, setTitle] = useState("")
  const [loadError, setLoadError] = useState("")
  const [exportError, setExportError] = useState("")
  const [exporting, setExporting] = useState<ExportKind | null>(null)
  const chatRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    ;(async () => {
      try {
        const response = await fetch(`/api/documents/${encodeURIComponent(deckId)}`, { cache: "no-store", signal: controller.signal })
        if (!response.ok) {
          setLoadError(response.status === 404 ? "Bu sunum bulunamadı." : await readApiError(response, "Sunum yüklenemedi."))
          return
        }
        const document = await response.json() as { title?: string }
        setTitle((current) => current || (document.title ?? ""))
      } catch {
        if (!controller.signal.aborted) setLoadError("Sunum yüklenemedi. Bağlantınızı kontrol edin.")
      }
    })()
    return () => controller.abort()
  }, [deckId])

  async function download(kind: ExportKind) {
    setExporting(kind)
    setExportError("")
    try {
      await downloadPresentation({ id: deckId, title, kind })
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Dışa aktarma başarısız oldu.")
    } finally {
      setExporting(null)
    }
  }

  if (loadError) {
    return (
      <div className="flex h-full w-full items-center justify-center p-6">
        <div className="ui-card max-w-md p-8 text-center">
          <p role="alert" className="text-sm text-ink">{loadError}</p>
          <Link href={NEW_PRESENTATION_HREF} className="ui-btn-primary ui-lg mt-4">Yeni sunum</Link>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <header className="border-b border-line bg-surface px-4 py-3">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2">
          <h1 className="min-w-0 truncate text-base font-semibold text-ink">{title || "Sunum"}</h1>
          <ModeSwitch mode="quick" deckId={deckId} />
        </div>
        <div className="mx-auto mt-3 flex max-w-3xl flex-wrap gap-2" role="toolbar" aria-label="Sunum işlemleri">
          <Link href={`${editorPath(deckId)}?panel=kapali`} className="ui-btn-primary ui-lg">Sunumu aç</Link>
          <Link href={`${editorPath(deckId)}?panel=acik`} className="ui-btn ui-lg">Slaytları düzenle</Link>
          <button type="button" className="ui-btn ui-lg" onClick={() => chatRef.current?.querySelector("textarea")?.focus()}>Yeni soru sor</button>
          <button type="button" className="ui-btn ui-lg" disabled={exporting !== null} aria-busy={exporting === "pdf"} onClick={() => void download("pdf")}>PDF indir</button>
          <button type="button" className="ui-btn ui-lg" disabled={exporting !== null} aria-busy={exporting === "pptx"} onClick={() => void download("pptx")}>PPTX indir</button>
          <Link href={NEW_PRESENTATION_HREF} className="ui-btn ui-lg ml-auto">+ Yeni sunum</Link>
        </div>
        {exportError ? <p role="alert" className="mx-auto mt-2 max-w-3xl text-sm text-danger">{exportError}</p> : null}
      </header>
      <div ref={chatRef} className="flex min-h-0 flex-1">
        <ChatWorkspace
          centered
          deckId={deckId}
          ensureDeckId={async () => deckId}
          getActiveSlideId={() => null}
          beforeSend={async () => true}
          onBusyChange={() => {}}
          offerDeck={false}
          inputPlaceholder="Sorunuzu ya da istediğiniz değişikliği yazın"
          onGeneratedOrUpdated={async (deck) => {
            if (!deck) return
            if (deck.title) setTitle(deck.title)
            await refreshPresentations()
          }}
        />
      </div>
    </div>
  )
}
