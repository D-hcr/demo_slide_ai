"use client"

import { useEffect, useRef, useState } from "react"
import { requestGeneratedImage } from "@/lib/image/client"

/**
 * "Görseli yenile" on the slide itself. The current picture stays until a new one has
 * arrived, and only this image element changes.
 */
export default function ImageRefreshControl({
  box,
  prompt,
  onGenerated,
}: {
  box: { x: number; y: number; width: number; height: number }
  prompt: string
  onGenerated: (url: string) => void
}) {
  const [status, setStatus] = useState<"idle" | "loading" | "failed">("idle")
  const controllerRef = useRef<AbortController | null>(null)
  // The request can outlive a render; always apply the result to the latest slide.
  const onGeneratedRef = useRef(onGenerated)
  useEffect(() => {
    onGeneratedRef.current = onGenerated
  }, [onGenerated])
  useEffect(() => () => controllerRef.current?.abort(), [])

  if (prompt.trim().length < 3) return null

  async function refresh() {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setStatus("loading")
    try {
      // A new seed, otherwise the same prompt would return the same picture.
      const result = await requestGeneratedImage(prompt, crypto.getRandomValues(new Uint32Array(1))[0], controller.signal)
      if (controller.signal.aborted) return
      setStatus("idle")
      onGeneratedRef.current(result.imageUrl)
    } catch {
      if (!controller.signal.aborted) setStatus("failed")
    }
  }

  const stop = (event: React.SyntheticEvent) => event.stopPropagation()

  return (
    <div
      className="pointer-events-none absolute z-30 flex flex-col items-end gap-1 p-1.5"
      style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}
    >
      {status === "idle" ? (
        <button type="button" className="ui-btn pointer-events-auto shadow-lg" onPointerDown={stop} onClick={(event) => { stop(event); void refresh() }}>
          ↻ Görseli yenile
        </button>
      ) : (
        <div className="ui-card pointer-events-auto m-auto flex max-w-full flex-col items-center gap-2 p-3 text-center text-xs text-ink" role="status" onPointerDown={stop}>
          {status === "loading" ? (
            <>
              <span>Yeni görsel hazırlanıyor…</span>
              <span role="progressbar" aria-label="Görsel yükleniyor" className="block h-1.5 w-32 overflow-hidden rounded-full bg-subtle">
                <span className="block h-full w-1/2 animate-pulse rounded-full bg-accent" />
              </span>
              <button type="button" className="ui-btn" onClick={(event) => { stop(event); controllerRef.current?.abort(); setStatus("idle") }}>İptal</button>
            </>
          ) : (
            <>
              <span>Yeni görsel alınamadı; mevcut görsel korundu.</span>
              <span className="flex flex-wrap justify-center gap-1">
                <button type="button" className="ui-btn" onClick={(event) => { stop(event); void refresh() }}>Tekrar dene</button>
                <button type="button" className="ui-btn" onClick={(event) => { stop(event); setStatus("idle") }}>Kapat</button>
              </span>
            </>
          )}
        </div>
      )}
    </div>
  )
}
