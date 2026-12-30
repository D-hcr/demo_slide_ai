/**
 * "Use the pictures of my document, do not generate new ones": reading that wish
 * from a request, and making slides that ask for no generated picture.
 */
import { canonicalizeSlide } from "@/lib/presentation/canonical"
import { removeSlideImage } from "@/lib/presentation/slideEdits"
import { normalizeImagePrompt } from "@/lib/image/normalization"
import type { PresentationElement, Slide } from "@/types/slide"

const PICTURE = "(?:görsel|resim|resm|fotoğraf|şekil|grafik)[a-zçğıöşü]*"
const NO_GENERATION = new RegExp(
  `(?:(?<![a-zçğıöşü])(?:yeni|ek)\\s+)?`
  + `(?:(?<![a-zçğıöşü])(?:a[iı]|yapay zek[aâ])(?:\\s+(?:ile|yardımıyla))?\\s+)?(?:(?:yeni|ek)\\s+)?(?<![a-zçğıöşü])(?:${PICTURE}\\s+)?`
  + `(?:(?<![a-zçğıöşü])${PICTURE})\\s+(?:üretme(?:yin|sin|den)?|oluşturma(?:yın|sın|dan)?)(?![a-zçğıöşü])`,
  "g",
)
const USE_DOCUMENT_PICTURES = new RegExp(
  `(?<![a-zçğıöşü])(?:doküman|döküman|dosya|belge|pdf|pptx|rapor|kaynak)[a-zçğıöşü'’]*(?:\\s+[^\\s.,;!?]+){0,2}?\\s+${PICTURE}\\s+kullan(?!ma(?![a-zçğıöşü]))[a-zçğıöşü]*`,
  "g",
)
const FILLER = new Set("ve ama fakat lütfen sadece yalnızca ile de da bir ayrıca".split(" "))

export type ImagePolicy = {
  /** Put the pictures embedded in the uploaded files on the slides. */
  documentImages: boolean
  /** Ask no model or image service for a picture. */
  noGeneratedImages: boolean
  /** The request without these wishes, so their words are not read as commands. */
  rest: string
}

export function imagePolicy(text: string): ImagePolicy {
  // Turkish lower-casing turns the "AI" of a request into "aı".
  const lower = text.toLocaleLowerCase("tr-TR")
  const spans: Array<[number, number]> = []
  const find = (pattern: RegExp) => {
    const found = [...lower.matchAll(pattern)]
    for (const match of found) spans.push([match.index, match.index + match[0].length])
    return found.length > 0
  }
  const documentImages = find(USE_DOCUMENT_PICTURES)
  const refused = find(NO_GENERATION)
  let rest = text
  if (lower.length === text.length) {
    for (const [start, end] of spans.sort((left, right) => right[0] - left[0])) {
      rest = `${rest.slice(0, start)} ${rest.slice(end)}`
    }
  }
  rest = rest.replace(/\s+/g, " ").replace(/\s*([,;])(?:\s*[,;.])+/g, "$1").replace(/^[\s,;.!]+|[\s,;]+$/g, "")
  if (rest.toLocaleLowerCase("tr-TR").split(/[^\p{L}\p{N}]+/u).every((word) => !word || FILLER.has(word))) rest = ""
  // Asking for the document's own pictures is also asking for no invented ones.
  return { documentImages, noGeneratedImages: refused || documentImages, rest }
}

/** Whether a picture box would be filled by generating one. */
export function wantsGeneration(prompt: string | undefined, imageUrl: string | undefined, fallback: boolean | undefined) {
  return !imageUrl && !fallback && normalizeImagePrompt(prompt ?? "").length >= 3
}

export const needsGeneratedImage = (element: PresentationElement) =>
  element.type === "image" && !element.hidden && wantsGeneration(element.imagePrompt, element.imageUrl, element.imageFallback)

/** A deck without a single picture prompt was made without generated pictures. */
export function deckUsesGeneratedImages(slides: Slide[]) {
  return slides.some((slide) => slide.imagePrompt.trim() || slide.elements?.some(needsGeneratedImage))
}

/** Removes picture boxes that have no picture and gives their room to the text. */
export function withoutPendingImages(input: Slide): Slide {
  const source = canonicalizeSlide(input)
  let slide = source
  for (const element of source.elements ?? []) {
    if (element.type === "image" && !element.hidden && !element.imageUrl) {
      slide = removeSlideImage(slide, element.id) ?? slide
    }
  }
  return slide.imageUrl ? slide : { ...slide, imagePrompt: "", visualBrief: undefined }
}
