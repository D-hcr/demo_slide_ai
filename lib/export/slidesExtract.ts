import type { PresentationElement } from "@/types/slide"

export type ExportSlide = {
  id?: string
  title?: string
  bullets?: string[]
  imagePrompt?: string
  imageUrl?: string
  imageData?: string
  layout?: string
  elements?: PresentationElement[]
  background?: { color?: string; imageUrl?: string }
  [key: string]: unknown
}

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as JsonRecord
    : null
}

function normalizeSlides(value: unknown): ExportSlide[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const slide = asRecord(entry)
    if (!slide) return []
    return [{
      ...slide,
      title: typeof slide.title === "string" ? slide.title : undefined,
      bullets: Array.isArray(slide.bullets)
        ? slide.bullets.map((bullet) => String(bullet ?? ""))
        : undefined,
      imagePrompt: typeof slide.imagePrompt === "string" ? slide.imagePrompt : undefined,
      imageUrl: typeof slide.imageUrl === "string" ? slide.imageUrl : undefined,
      imageData: typeof slide.imageData === "string" ? slide.imageData : undefined,
      layout: typeof slide.layout === "string" ? slide.layout : undefined,
      elements: Array.isArray(slide.elements) ? slide.elements as PresentationElement[] : undefined,
      background: asRecord(slide.background) as ExportSlide["background"],
    }]
  })
}

export function extractSlidesFromContent(content: unknown): ExportSlide[] {
  if (!content) return []

  if (typeof content === "string") {
    try {
      return extractSlidesFromContent(JSON.parse(content))
    } catch {
      return []
    }
  }

  const directSlides = normalizeSlides(content)
  if (directSlides.length || Array.isArray(content)) return directSlides

  const root = asRecord(content)
  if (!root) return []

  for (const candidate of [root.slides, root.content]) {
    if (Array.isArray(candidate)) return normalizeSlides(candidate)
  }

  const artifact = asRecord(root.artifact)
  const state = asRecord(artifact?.state)
  const stateDeck = asRecord(state?.deck)
  if (Array.isArray(stateDeck?.slides)) return normalizeSlides(stateDeck.slides)

  const artifactDeck = asRecord(artifact?.deck)
  return normalizeSlides(artifactDeck?.slides)
}

export function getExportDebugInfo(content: unknown) {
  const root = asRecord(content)
  const artifact = asRecord(root?.artifact)
  const state = asRecord(artifact?.state)
  const deck = asRecord(state?.deck)
  return {
    type: typeof content,
    keys: root ? Object.keys(root) : null,
    hasArtifact: artifact !== null,
    slidesLen: Array.isArray(deck?.slides) ? deck.slides.length : null,
  }
}
