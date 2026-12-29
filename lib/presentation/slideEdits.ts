/** Pure slide edits shared by the canvas, the editor view and chat commands. */
import type { PresentationElement, Slide } from "@/types/slide"
import { buildDefaultElements, findTitleElement, setSlideTitle } from "@/lib/presentation/canonical"
import { LIMITS } from "@/server/validation/limits"

const TEXT_TYPES = new Set<PresentationElement["type"]>(["text", "list", "quote", "stat"])

export function isInlineEditable(element: Pick<PresentationElement, "type">) {
  return TEXT_TYPES.has(element.type)
}

/** Lists and quotes are edited one bullet per line; every other text is a single field. */
export function isMultilineElement(element: Pick<PresentationElement, "type">) {
  return element.type === "list" || element.type === "quote"
}

export function inlineEditValue(element: PresentationElement) {
  return element.type === "list" ? (element.items ?? []).join("\n") : element.text ?? ""
}

function bulletLines(value: string) {
  return value
    .split("\n")
    .map((line) => line.replace(/^\s*[•\-–]\s+/, "").trim().slice(0, LIMITS.bulletCharacters))
    .filter(Boolean)
    .slice(0, LIMITS.bulletCount)
}

/**
 * Applies text typed directly on the slide and keeps the slide fields in step with the
 * element. Only that element changes. Returns the same object when nothing changes.
 */
export function applyInlineText(slide: Slide, elementId: string, value: string): Slide {
  const elements = slide.elements ?? []
  const element = elements.find((item) => item.id === elementId)
  if (!element || !isInlineEditable(element) || value === inlineEditValue(element)) return slide
  const replace = (patch: Partial<PresentationElement>) =>
    elements.map((item) => item.id === elementId ? { ...item, ...patch } : item)
  // Enter starts a new line in a text box; only the line breaks are tidied.
  const single = value.replace(/[ \t]*\n[ \t]*/g, "\n").replace(/\n{3,}/g, "\n\n").trim()

  if (element.id === findTitleElement(slide)?.id) {
    // A slide always keeps a title.
    return single ? setSlideTitle(slide, single.slice(0, LIMITS.slideTitleCharacters)) : slide
  }

  if (element.type === "list") {
    const next = replace({ items: bulletLines(value) })
    return {
      ...slide,
      elements: next,
      bullets: next.filter((item) => item.type === "list").flatMap((item) => item.items ?? []),
    }
  }

  if (slide.subtitle && element.text === slide.subtitle) {
    const subtitle = single.slice(0, LIMITS.slideSubtitleCharacters)
    return { ...slide, subtitle: subtitle || undefined, elements: replace({ text: subtitle }) }
  }

  if (element.type === "quote") {
    const bullets = bulletLines(value)
    return bullets.length ? { ...slide, bullets, elements: replace({ text: bullets.join("\n") }) } : slide
  }

  const position = slide.bullets.indexOf(element.text ?? "")
  if (position >= 0) {
    // A card or figure is one bullet; emptying it would leave a blank box behind.
    const bullet = single.slice(0, LIMITS.bulletCharacters)
    if (!bullet) return slide
    return {
      ...slide,
      bullets: slide.bullets.map((item, index) => index === position ? bullet : item),
      elements: replace({ text: bullet }),
    }
  }

  return { ...slide, elements: replace({ text: value.trim().slice(0, LIMITS.elementTextCharacters) }) }
}

/**
 * Hides the picture (or every picture) of a slide and gives the text its room.
 * Returns null when there is no picture to remove.
 */
export function removeSlideImage(slide: Slide, elementId?: string): Slide | null {
  const targets = (slide.elements ?? []).filter((element) =>
    element.type === "image" && !element.hidden && (!elementId || element.id === elementId))
  if (!targets.length) return null
  const removed = new Set(targets.map((element) => element.id))
  // Full-bleed pictures sit behind the text; only a side picture frees space.
  const sideBySide = targets.some((element) => element.width < 0.99)
  const elements = (slide.elements ?? []).map((element) => {
    if (removed.has(element.id)) return { ...element, imageUrl: undefined, imagePrompt: "", imageFallback: true, hidden: true }
    if (sideBySide && element.type === "list") return { ...element, x: 0.07, width: 0.86 }
    return element
  })
  const remaining = elements.find((element) => element.type === "image" && !element.hidden)
  return { ...slide, elements, imageUrl: remaining?.imageUrl, imagePrompt: remaining?.imagePrompt ?? "" }
}

/**
 * Brings back a removed picture's place before a new one is generated: the picture and
 * the lists that had widened into its area return to the layout's own geometry.
 */
export function restoreSlideImageArea(slide: Slide): Slide {
  const elements = slide.elements ?? []
  if (!elements.some((element) => element.type === "image" && element.hidden)) return slide
  const defaults = buildDefaultElements(slide)
  const boxes = (type: PresentationElement["type"]) => defaults
    .filter((element) => element.type === type)
    .map(({ x, y, width, height }) => ({ x, y, width, height }))
  const lists = boxes("list")
  const images = boxes("image")
  let list = 0
  let image = 0
  return {
    ...slide,
    elements: elements.map((element) => {
      if (element.type === "list") return { ...element, ...lists[list++] }
      if (element.type !== "image") return element
      const box = images[image++]
      return element.hidden ? { ...element, ...box, hidden: false, imageFallback: false } : element
    }),
  }
}

/**
 * Puts an uploaded picture on the slide: into its picture area when the layout
 * has one, otherwise in a new box beside the text. Crop, resize, focal point and
 * removal then work on it like on any other picture.
 */
export function setSlideImage(slide: Slide, url: string, altText: string, id: string): Slide | null {
  const restored = restoreSlideImageArea(slide)
  const elements = restored.elements ?? []
  const alt = altText.slice(0, LIMITS.altTextCharacters)
  const target = elements.find((element) => element.type === "image" && !element.hidden)
  if (target) {
    return {
      ...restored,
      imageUrl: url,
      elements: elements.map((element) => element.id === target.id
        ? { ...element, imageUrl: url, imageFallback: false, altText: alt, crop: undefined }
        : element),
    }
  }
  if (elements.length >= LIMITS.elementCount) return null
  return {
    ...restored,
    imageUrl: url,
    elements: [
      // A list that spans the slide gives up the right side to the picture.
      ...elements.map((element) => element.type === "list" && element.x + element.width > 0.54 && element.x < 0.4
        ? { ...element, width: 0.54 - element.x }
        : element),
      {
        id,
        type: "image" as const,
        imageUrl: url,
        altText: alt,
        x: 0.56,
        y: 0.24,
        width: 0.38,
        height: 0.56,
        rotation: 0,
        zIndex: Math.min(100, Math.max(0, ...elements.map((element) => element.zIndex)) + 1),
        opacity: 1,
        hidden: false,
      },
    ],
  }
}

/** Adds an empty-purpose text box above everything else without touching existing elements. */
export function addTextBox(slide: Slide, id: string, text = "Yeni metin"): Slide | null {
  const elements = slide.elements ?? []
  if (elements.length >= LIMITS.elementCount) return null
  // Each further box starts a little higher so it does not hide the previous one.
  const step = elements.filter((element) => element.type === "text").length % 4
  return {
    ...slide,
    elements: [...elements, {
      id,
      type: "text",
      text: text.slice(0, LIMITS.elementTextCharacters),
      x: 0.06,
      y: 0.84 - step * 0.04,
      width: 0.45,
      height: 0.1,
      rotation: 0,
      zIndex: Math.min(100, Math.max(0, ...elements.map((element) => element.zIndex)) + 1),
      fontSize: 22,
      opacity: 1,
      hidden: false,
    }],
  }
}
