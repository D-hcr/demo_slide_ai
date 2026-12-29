"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { PresentationElement, SlideTheme } from "@/types/slide"
import { requestGeneratedImage } from "@/lib/image/client"
import { normalizeImagePrompt } from "@/lib/image/normalization"
import { wantsGeneration } from "@/lib/presentation/imagePolicy"

type ImageStatus = "idle" | "queued" | "loading" | "ready" | "failed" | "fallback"

/** Small themed artwork shown instead of an empty box. */
function Illustration({ theme }: { theme: SlideTheme }) {
  const { accent, accentSecondary, surfaceElevated } = theme.tokens
  return (
    <svg viewBox="0 0 160 110" aria-hidden="true" style={{ width: "28%", maxWidth: 96 }}>
      <rect x="8" y="10" width="144" height="90" rx={Math.min(16, theme.tokens.radius)} fill={surfaceElevated} />
      <circle cx="116" cy="36" r="12" fill={accentSecondary} />
      <path d="M22 88 L62 42 L92 76 L108 60 L138 88 Z" fill={accent} opacity="0.85" />
    </svg>
  )
}

type SlideImageProps = {
  theme: SlideTheme
  showActions?: boolean
  /** Where to draw the actions when something (a cover overlay) lies on top of the picture. */
  actionsHost?: HTMLElement | null
  /** Fills the whole slide, behind everything else. */
  cover?: boolean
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

export function SlideImage({
  theme,
  showActions = false,
  actionsHost,
  cover = false,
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

  const frame = {
    background: theme.tokens.accentSoft,
    color: theme.tokens.primaryText,
    fontFamily: theme.tokens.bodyFont,
  }

  if (!sourceUrl && !fallbackMode && (status === "queued" || status === "loading")) {
    return (
      <div className="flex h-full w-full animate-pulse flex-col items-center justify-center gap-3 text-center" style={frame} data-image-state={status}>
        <Illustration theme={theme} />
        <div className="text-base font-semibold">{status === "queued" ? "Görsel sırada…" : "Görsel hazırlanıyor…"}</div>
        <div role="progressbar" aria-label="Görsel yükleniyor" className="h-2 w-2/3 max-w-56 overflow-hidden rounded-full" style={{ background: theme.tokens.surfaceElevated }}>
          <div className="h-full w-1/2 animate-pulse rounded-full" style={{ background: theme.tokens.accent }} />
        </div>
        {showActions ? (
          <button
            type="button"
            className="rounded-full border px-3 py-1.5 text-sm font-semibold"
            style={{ zoom: "var(--control-scale, 1)", borderColor: theme.tokens.accent, background: theme.tokens.surfaceElevated, color: theme.tokens.primaryText }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              setCancelled(true)
              controllerRef.current?.abort()
            }}
          >
            İptal
          </button>
        ) : null}
      </div>
    )
  }

  if (!displayedUrl || displayedUrl === failedUrl || (!sourceUrl && status === "failed")) {
    const state: ImageStatus = fallbackMode ? "fallback" : status === "failed" || failedUrl ? "failed" : "idle"
    const action = (label: string, onClick: () => void) => (
      <button
        type="button"
        className="rounded-full border px-3 py-1.5 text-sm font-semibold"
        style={{ borderColor: theme.tokens.accent, background: theme.tokens.surfaceElevated, color: theme.tokens.primaryText }}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          onClick()
        }}
      >
        {label}
      </button>
    )
    const controls = showActions ? (
      <div className="flex flex-col items-center gap-2" style={{ zoom: "var(--control-scale, 1)" }}>
        {state === "failed" ? <div className="text-sm font-semibold">{cancelled ? "Görsel iptal edildi" : "Görsel üretilemedi"}</div> : null}
        <div className="flex flex-wrap justify-center gap-2">
            {prompt.length >= 3 ? action("Tekrar dene", () => {
              setFallbackMode(false)
              setFailedUrl(undefined)
              setRetry((value) => ({ nonce: (value?.nonce ?? 0) + 1, replacedUrl: imageUrl }))
            }) : null}
            {!fallbackMode ? action("Güvenli placeholder kullan", () => {
              setFallbackMode(true)
              setStatus("fallback")
              onUseFallback?.()
            }) : null}
            {action("Görseli kaldır", () => onRemoved?.())}
        </div>
      </div>
    ) : null
    if (compact) {
      return (
        <div className="flex h-full w-full items-center justify-end gap-3 whitespace-nowrap" style={{ color: theme.tokens.mutedText, fontFamily: theme.tokens.bodyFont }} data-image-state={state}>
          {controls}
        </div>
      )
    }
    // Without a picture the box is a quiet card, not a block of accent colour.
    const quiet = cover ? frame : {
      ...frame,
      background: theme.tokens.surfaceElevated,
      color: theme.tokens.mutedText,
      border: `1px solid ${theme.tokens.border}`,
      borderRadius: theme.tokens.radius,
    }
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-3 text-center" style={quiet} data-image-state={state}>
        {/* A mark for a failed or chosen placeholder; a cover stays a plain backdrop. */}
        {state !== "idle" && !cover ? <Illustration theme={theme} /> : null}
        {controls && actionsHost ? createPortal(
          <div className="pointer-events-auto flex flex-col items-center gap-2 rounded-xl p-2 shadow-lg" style={frame}>{controls}</div>,
          actionsHost,
        ) : controls}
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
