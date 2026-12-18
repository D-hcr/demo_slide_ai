import type { PresentationElement, Slide, SlideTheme } from "@/types/slide"
import { PRESENTATION_HEIGHT, PRESENTATION_WIDTH } from "@/lib/presentation/canonical"

export function normalizedBoxToPixels(element: PresentationElement) {
  return {
    x: element.x * PRESENTATION_WIDTH,
    y: element.y * PRESENTATION_HEIGHT,
    width: element.width * PRESENTATION_WIDTH,
    height: element.height * PRESENTATION_HEIGHT,
  }
}

export function scaledCanvasSize(containerWidth: number) {
  const scale = containerWidth / PRESENTATION_WIDTH
  return { width: containerWidth, height: PRESENTATION_HEIGHT * scale, scale }
}

export function elementsOverlap(left: PresentationElement, right: PresentationElement) {
  if (left.hidden || right.hidden) return false
  return left.x < right.x + right.width
    && left.x + left.width > right.x
    && left.y < right.y + right.height
    && left.y + left.height > right.y
}

export function estimateTextFontSize(
  text: string,
  element: PresentationElement,
  theme: SlideTheme
) {
  const target = element.fontSize ?? 32
  const minimum = theme.minimumFontSize ?? 18
  const pixels = normalizedBoxToPixels(element)
  const usableWidth = Math.max(1, pixels.width - (element.padding ?? 0) * 2)
  const usableHeight = Math.max(1, pixels.height - (element.padding ?? 0) * 2)
  const approximateCharactersPerLine = Math.max(1, usableWidth / (target * 0.55))
  const lines = Math.max(1, Math.ceil(text.length / approximateCharactersPerLine))
  const requiredHeight = lines * target * (element.lineHeight ?? 1.2)
  if (requiredHeight <= usableHeight) return target
  return Math.max(minimum, Math.floor(target * usableHeight / requiredHeight))
}

export function inspectSlideLayout(slide: Slide, theme: SlideTheme) {
  const elements = (slide.elements ?? []).filter((element) => !element.hidden)
  const outsideCanvas = elements.filter((element) =>
    element.x < 0 || element.y < 0 || element.x + element.width > 1 || element.y + element.height > 1
  ).map((element) => element.id)
  const overlaps: Array<[string, string]> = []
  for (let left = 0; left < elements.length; left += 1) {
    for (let right = left + 1; right < elements.length; right += 1) {
      if (elements[left].type === "shape" || elements[right].type === "shape") continue
      if (elementsOverlap(elements[left], elements[right])) overlaps.push([elements[left].id, elements[right].id])
    }
  }
  const overflowRisk = elements.flatMap((element) => {
    const text = element.type === "list" ? (element.items ?? []).join(" ") : element.text ?? ""
    if (!text) return []
    return estimateTextFontSize(text, element, theme) <= (theme.minimumFontSize ?? 18) ? [element.id] : []
  })
  return { outsideCanvas, overlaps, overflowRisk }
}
