"use client"

import type { PresentationElement, Slide, SlideTheme } from "@/types/slide"
import SlideCanvas from "./SlideCanvas"
import { applyInlineText, removeSlideImage } from "@/lib/presentation/slideEdits"
import { fitBoxes } from "@/lib/presentation/formatting"
import { resolveSlideVisuals } from "@/lib/presentation/theming"

export default function ActiveSlideView({
  slide,
  theme,
  selectedIds,
  onSelectElement,
  onChange,
  showGrid,
  snapToGrid,
  generateImages = true,
  toolsHost,
}: {
  slide: Slide
  theme: SlideTheme
  selectedIds: readonly string[]
  onSelectElement: (id: string | null, additive?: boolean) => void
  onChange: (updated: Slide) => void
  showGrid?: boolean
  snapToGrid?: boolean
  generateImages?: boolean
  toolsHost?: HTMLElement | null
}) {
  function updateElements(updated: PresentationElement[]) {
    const byId = new Map(updated.map((element) => [element.id, element]))
    onChange({
      ...slide,
      elements: (slide.elements ?? []).map((element) => byId.get(element.id) ?? element),
    })
  }

  return (
    <SlideCanvas
      // A picture request belongs to one slide and is cancelled when another one is opened.
      key={slide.id}
      slide={slide}
      theme={theme}
      interactive
      selectedIds={selectedIds}
      onSelectElement={onSelectElement}
      onElementsChange={updateElements}
      onElementsDelete={(ids) => onChange({
        ...slide,
        elements: (slide.elements ?? []).filter((element) => !ids.includes(element.id)),
      })}
      toolsHost={toolsHost}
      onImageCrop={(id, crop) => onChange({
        ...slide,
        elements: (slide.elements ?? []).map((element) => element.id === id ? { ...element, crop } : element),
      })}
      onImageGenerated={(id, imageUrl) => {
        const elements = (slide.elements ?? []).map((element) =>
          element.id === id ? { ...element, imageUrl, imageFallback: false } : element
        )
        const primaryImage = elements.find((element) => element.type === "image")
        onChange({ ...slide, elements, imageUrl: primaryImage?.imageUrl })
      }}
      onImageRemoved={(id) => {
        const updated = removeSlideImage(slide, id)
        if (updated) onChange(updated)
      }}
      onTextCommit={(id, value) => {
        const updated = applyInlineText(slide, id, value)
        // Longer text gets a taller box instead of ever smaller letters.
        if (updated !== slide) onChange(fitBoxes(updated, [id], resolveSlideVisuals(updated, theme).elements))
      }}
      onImageFallback={(id) => {
        const elements = (slide.elements ?? []).map((element) =>
          element.id === id ? { ...element, imageUrl: undefined, imageFallback: true } : element
        )
        const primaryImage = elements.find((element) => element.type === "image")
        onChange({ ...slide, elements, imageUrl: primaryImage?.imageUrl })
      }}
      enableImageGeneration={generateImages}
      showGrid={showGrid}
      snapToGrid={snapToGrid}
      className="rounded-xl shadow-2xl"
    />
  )
}
