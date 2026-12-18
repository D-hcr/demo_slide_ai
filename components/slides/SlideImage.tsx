"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import type { PresentationElement } from "@/types/slide"

type SlideImageProps = {
  imagePrompt: string
  imageUrl?: string
  altText?: string
  crop?: PresentationElement["crop"]
  onGenerated?: (url: string) => void
  onFailed?: () => void
  enableAI?: boolean
  seed?: number | string
  className?: string
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForImage(url: string, tries = 4, delayMs = 250) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      await new Promise<void>((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve()
        image.onerror = () => reject(new Error("Image failed to load"))
        image.src = url
      })
      return true
    } catch {
      if (attempt < tries - 1) await sleep(delayMs)
    }
  }
  return false
}

function isAbortError(error: unknown) {
  if (!(error instanceof Error)) return false
  return error.name === "AbortError" || error.message.toLowerCase().includes("aborted")
}

export function SlideImage({
  imagePrompt,
  imageUrl,
  altText,
  crop,
  onGenerated,
  onFailed,
  enableAI = true,
  seed,
  className,
}: SlideImageProps) {
  const [generatedUrl, setGeneratedUrl] = useState<string>()
  const [status, setStatus] = useState<"idle" | "loading" | "failed">("idle")
  const [retryNonce, setRetryNonce] = useState(0)
  const onGeneratedRef = useRef(onGenerated)
  const onFailedRef = useRef(onFailed)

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

  const prompt = imagePrompt.trim()
  const displayedUrl = imageUrl ?? generatedUrl

  useEffect(() => {
    if (!enableAI || !prompt || imageUrl) return
    const controller = new AbortController()
    let alive = true

    async function run() {
      setStatus("loading")
      setGeneratedUrl(undefined)
      try {
        const response = await fetch("/api/image/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt, seed: resolvedSeed + retryNonce * 99_991 }),
          signal: controller.signal,
        })
        if (!response.ok) throw new Error("Image generation failed")
        const value = await response.json() as { imageUrl?: unknown; verified?: unknown }
        if (typeof value.imageUrl !== "string" || value.verified !== true) {
          throw new Error("Image response was not verified")
        }
        const loaded = await waitForImage(value.imageUrl)
        if (!loaded) throw new Error("Verified image could not be decoded by the browser")
        if (!alive || controller.signal.aborted) return
        setGeneratedUrl(value.imageUrl)
        setStatus("idle")
        onGeneratedRef.current?.(value.imageUrl)
      } catch (error) {
        if (!alive || controller.signal.aborted || isAbortError(error)) return
        setStatus("failed")
        onFailedRef.current?.()
      }
    }

    void run()
    return () => {
      alive = false
      controller.abort()
    }
  }, [enableAI, imageUrl, prompt, resolvedSeed, retryNonce])

  if (status === "loading") {
    return (
      <div className="flex h-full w-full animate-pulse items-center justify-center bg-gradient-to-br from-slate-200 to-blue-100 text-lg font-semibold text-slate-500">
        Görsel hazırlanıyor…
      </div>
    )
  }

  if (!displayedUrl || status === "failed") {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-slate-100 via-blue-50 to-indigo-100 p-6 text-center text-slate-600">
        <div className="text-lg font-semibold">Görsel şu anda kullanılamıyor</div>
        {enableAI && prompt ? (
          <button
            type="button"
            className="rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
            onClick={(event) => {
              event.stopPropagation()
              setRetryNonce((value) => value + 1)
            }}
          >
            Yeniden dene
          </button>
        ) : null}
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
          setStatus("failed")
          onFailedRef.current?.()
        }}
      />
    </>
  )
}
