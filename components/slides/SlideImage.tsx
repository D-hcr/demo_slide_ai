"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import type { PresentationElement, SlideTheme } from "@/types/slide"
import { requestGeneratedImage } from "@/lib/image/client"
import { normalizeImagePrompt } from "@/lib/image/normalization"
import { wantsGeneration } from "@/lib/presentation/imagePolicy"

type ImageStatus = "idle" | "queued" | "loading" | "ready" | "failed" | "fallback"

type SlideImageProps = {
  theme: SlideTheme
  showActions?: boolean
  /** The picture gave up its area; only the status strip is left. */
  compact?: boolean
  onFailureChange?: (failed: boolean) => void
  imagePrompt: string
  imageUrl?: string
  altText?: string
  crop?: PresentationElement["crop"]
  onGenerated?: (url: string) => void
  onFailed?: () => void
  onRemoved?: () => void
  onUseFallback?: () => void
  fallback?: boolean
  enableAI?: boolean
  seed?: number | string
  className?: string
}

function StatusAction({ theme, label, onPress }: { theme: SlideTheme; label: string; onPress: () => void }) {
  return (
    <button
      type="button"
      className="rounded-full border px-2.5 py-1 text-xs font-semibold"
      style={{ borderColor: theme.tokens.accent, background: theme.tokens.surfaceElevated, color: theme.tokens.primaryText }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        onPress()
      }}
    >
      {label}
    </button>
  )
}

export function SlideImage({
  theme,
  showActions = false,
  compact = false,
  onFailureChange,
  imagePrompt,
  imageUrl,
  altText,
  crop,
  onGenerated,
  onFailed,
  onRemoved,
  onUseFallback,
  fallback = false,
  enableAI = true,
  seed,
  className,
}: SlideImageProps) {
  const [generatedUrl, setGeneratedUrl] = useState<string>()
  const [status, setStatus] = useState<ImageStatus>(fallback ? "fallback" : "idle")
  const [failedUrl, setFailedUrl] = useState<string>()
  const [retry, setRetry] = useState<{ nonce: number; replacedUrl?: string }>()
  const [fallbackMode, setFallbackMode] = useState(fallback)
  const [cancelled, setCancelled] = useState(false)
  const controllerRef = useRef<AbortController | null>(null)
  const onGeneratedRef = useRef(onGenerated)
  const onFailedRef = useRef(onFailed)
  const prompt = normalizeImagePrompt(imagePrompt)

  useEffect(() => {
    onGeneratedRef.current = onGenerated
    onFailedRef.current = onFailed
  }, [onFailed, onGenerated])

  const resolvedSeed = useMemo(() => {
    if (typeof seed === "number") return seed
    if (typeof seed === "string" && /^\d+$/.test(seed)) return Number(seed)
    let hash = 0
    for (const character of imagePrompt) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
    return hash
  }, [imagePrompt, seed])

  const sourceUrl = retry && retry.replacedUrl === imageUrl ? undefined : imageUrl
  const displayedUrl = sourceUrl ?? generatedUrl

  useEffect(() => {
    if (!enableAI || !wantsGeneration(prompt, sourceUrl, fallbackMode)) return
    let alive = true
    const controller = new AbortController()
    controllerRef.current = controller

    async function run() {
      setCancelled(false)
      setStatus("queued")
      setGeneratedUrl(undefined)
      try {
        const value = await requestGeneratedImage(
          prompt,
          resolvedSeed + (retry?.nonce ?? 0) * 99_991,
          controller.signal,
          () => { if (alive) setStatus("loading") },
        )
        if (!alive) return
        setGeneratedUrl(value.imageUrl)
        setStatus("ready")
        onGeneratedRef.current?.(value.imageUrl)
      } catch {
        if (!alive) return
        setStatus("failed")
        onFailedRef.current?.()
      }
    }

    void run()
    return () => {
      alive = false
      controller.abort()
    }
  }, [enableAI, fallbackMode, sourceUrl, prompt, resolvedSeed, retry])

  const failed = !fallbackMode && status !== "queued" && status !== "loading"
    && ((!sourceUrl && status === "failed") || (failedUrl !== undefined && failedUrl === displayedUrl))
  const onFailureChangeRef = useRef(onFailureChange)
  useEffect(() => {
    onFailureChangeRef.current = onFailureChange
  }, [onFailureChange])
  useEffect(() => {
    onFailureChangeRef.current?.(failed)
  }, [failed])

  const loading = !sourceUrl && !fallbackMode && (status === "queued" || status === "loading")
  const missing = !displayedUrl || displayedUrl === failedUrl || (!sourceUrl && status === "failed")

  if (loading || missing) {
    const state: ImageStatus = loading ? status : fallbackMode ? "fallback" : status === "failed" || failedUrl ? "failed" : "idle"
    // Only the editor says anything; thumbnails and locked slides show nothing at all.
    if (!showActions) return <div className="h-full w-full" data-image-state={state} />
    const chip = { background: theme.tokens.surfaceElevated, color: theme.tokens.mutedText, borderColor: theme.tokens.border, fontFamily: theme.tokens.bodyFont }
    const label = loading
      ? status === "queued" ? "Görsel sırada…" : "Görsel hazırlanıyor…"
      : cancelled ? "Görsel iptal edildi" : "Görsel kullanılamıyor"
    return (
      <div className={`flex h-full w-full gap-2 ${compact ? "items-end justify-end" : "flex-col items-center justify-center text-center"}`} data-image-state={state}>
        <div className="flex flex-wrap items-center justify-center gap-2" style={{ zoom: "var(--control-scale, 1)" }}>
          <span role="status" className="rounded-full border px-2.5 py-1 text-xs font-medium" style={chip}>{label}</span>
          {loading ? (
            <>
              <span role="progressbar" aria-label="Görsel yükleniyor" className="h-1.5 w-20 overflow-hidden rounded-full" style={{ background: theme.tokens.border }}>
                <span className="block h-full w-1/2 animate-pulse rounded-full" style={{ background: theme.tokens.accent }} />
              </span>
              <StatusAction theme={theme} label="İptal" onPress={() => {
                setCancelled(true)
                controllerRef.current?.abort()
              }} />
            </>
          ) : (
            <>
              {prompt.length >= 3 ? <StatusAction theme={theme} label="Tekrar dene" onPress={() => {
                setFallbackMode(false)
                setFailedUrl(undefined)
                setRetry((value) => ({ nonce: (value?.nonce ?? 0) + 1, replacedUrl: imageUrl }))
              }} /> : null}
              {!fallbackMode && !compact ? <StatusAction theme={theme} label="Metin düzenine geç" onPress={() => {
                setFallbackMode(true)
                setStatus("fallback")
                onUseFallback?.()
              }} /> : null}
              <StatusAction theme={theme} label="Görseli kaldır" onPress={() => onRemoved?.()} />
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      {/* The source is dynamically generated and verified before persistence; a Next image loader cannot safely proxy it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={displayedUrl}
        alt={altText || "Sunum görseli"}
        className={["h-full w-full", className].filter(Boolean).join(" ")}
        style={{
          objectFit: crop?.objectFit ?? "cover",
          objectPosition: `${(crop?.focalX ?? 0.5) * 100}% ${(crop?.focalY ?? 0.5) * 100}%`,
          transform: `scale(${crop?.zoom ?? 1})`,
        }}
        onError={() => {
          setFailedUrl(displayedUrl)
          onFailedRef.current?.()
        }}
      />
    </>
  )
}
