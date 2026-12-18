"use client"

import type { PresentationElement, Slide, SlideTheme } from "@/types/slide"
import SlideCanvas from "./SlideCanvas"

export default function ActiveSlideView({
  slide,
  theme,
  selectedElementId,
  onSelectElement,
  onChange,
}: {
  slide: Slide
  theme: SlideTheme
  selectedElementId: string | null
  onSelectElement: (id: string | null) => void
  onChange: (updated: Slide) => void
}) {
  function updateElement(updated: PresentationElement) {
    onChange({
      ...slide,
      elements: (slide.elements ?? []).map((element) => element.id === updated.id ? updated : element),
    })
  }

  return (
    <SlideCanvas
      slide={slide}
      theme={theme}
      interactive
      selectedElementId={selectedElementId}
      onSelectElement={onSelectElement}
      onElementChange={updateElement}
      onElementDelete={(id) => onChange({
        ...slide,
        elements: (slide.elements ?? []).filter((element) => element.id !== id),
      })}
      onImageGenerated={(id, imageUrl) => {
        const elements = (slide.elements ?? []).map((element) =>
          element.id === id ? { ...element, imageUrl } : element
        )
        const primaryImage = elements.find((element) => element.type === "image")
        onChange({ ...slide, elements, imageUrl: primaryImage?.imageUrl })
      }}
      enableImageGeneration
      className="rounded-xl shadow-2xl"
    />
  )
}
