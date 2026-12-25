/** Word-style formatting of the selected text elements; nothing else on the slide changes. */
import type { PresentationElement, Slide } from "@/types/slide"
import { isInlineEditable } from "@/lib/presentation/slideEdits"
import { textHeight, type ResolvedElement } from "@/lib/presentation/theming"
import { PRESENTATION_HEIGHT } from "@/lib/presentation/canonical"

export const FONT_SIZE_MIN = 12
export const FONT_SIZE_MAX = 96

const clampSize = (size: number) => Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(size)))

export function selectedTextElements<T extends Pick<PresentationElement, "id" | "type">>(elements: T[], ids: readonly string[]) {
  return elements.filter((element) => ids.includes(element.id) && isInlineEditable(element))
}

/** The value every selected element shares, or undefined when they differ. */
export function commonValue<T, V>(elements: T[], read: (element: T) => V): V | undefined {
  if (!elements.length) return undefined
  const first = read(elements[0])
  return elements.every((element) => read(element) === first) ? first : undefined
}

export function applyFormat(slide: Slide, ids: readonly string[], patch: Partial<PresentationElement>): Slide {
  const targets = new Set(selectedTextElements(slide.elements ?? [], ids).map((element) => element.id))
  if (!targets.size) return slide
  return { ...slide, elements: slide.elements!.map((element) => targets.has(element.id) ? { ...element, ...patch } : element) }
}

/** A box tall enough for its text, growing downwards and never past the bottom of the slide. */
export function grownHeight(element: ResolvedElement, fontSize?: number) {
  const needed = textHeight(element, fontSize) / PRESENTATION_HEIGHT
  return Math.min(1 - element.y, Math.max(element.height, Math.ceil(needed * 1000) / 1000))
}

/** Sets an exact size (or steps the size now on screen) and makes room for it. */
export function setFontSize(
  slide: Slide,
  ids: readonly string[],
  resolved: ResolvedElement[],
  size: number | { step: number },
): Slide {
  const shown = new Map(selectedTextElements(resolved, ids).map((element) => [element.id, element]))
  if (!shown.size) return slide
  return {
    ...slide,
    elements: slide.elements!.map((element) => {
      const view = shown.get(element.id)
      if (!view) return element
      const next = clampSize(typeof size === "number" ? size : (view.fontSize ?? 30) + size.step)
      return { ...element, fontSize: next, sizeLocked: true, height: Math.max(element.height, grownHeight(view, next)) }
    }),
  }
}

/** Grows only the boxes whose text no longer fits. */
export function fitBoxes(slide: Slide, ids: readonly string[], resolved: ResolvedElement[]): Slide {
  const shown = new Map(selectedTextElements(resolved, ids).map((element) => [element.id, element]))
  let changed = false
  const elements = (slide.elements ?? []).map((element) => {
    const view = shown.get(element.id)
    if (!view) return element
    const height = grownHeight(view)
    if (height <= element.height + 0.001) return element
    changed = true
    return { ...element, height }
  })
  return changed ? { ...slide, elements } : slide
}
