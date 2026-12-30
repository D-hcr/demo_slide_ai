"use client"

import { useState } from "react"
import type { PresentationElement, Slide, SlideTheme } from "@/types/slide"
import SlideCanvas from "./SlideCanvas"
import { applyInlineText, duplicatePicture, FREE_POSITION_QUESTION, hideSlidePicture, movePictureLayer, removeSlideImage, rotateClear } from "@/lib/presentation/slideEdits"
import { arrangePicture, coveredPictures, pictureCollides, reflowAroundPicture, settlePicture } from "@/lib/presentation/pictureLayout"
import { LIMITS } from "@/server/validation/limits"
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
  onImageReplace,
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
  /** Asks for a file to put into this picture element. */
  onImageReplace?: (elementId: string) => void
}) {
  const [notice, setNotice] = useState<{ slideId: string; text: string } | null>(null)
  const say = (text: string) => setNotice(text ? { slideId: slide.id, text } : null)

  function updateElements(updated: PresentationElement[]) {
    const byId = new Map(updated.map((element) => [element.id, element]))
    onChange({
      ...slide,
      elements: (slide.elements ?? []).map((element) => byId.get(element.id) ?? element),
    })
  }

  return (
    <>
    <SlideCanvas
      // A picture request belongs to one slide and is cancelled when another one is opened.
      key={slide.id}
      slide={slide}
      theme={theme}
      interactive
      selectedIds={selectedIds}
      onSelectElement={onSelectElement}
      onElementsChange={updateElements}
      onElementsDelete={(ids) => {
        // A deleted picture leaves the same way as with "Görseli kaldır": the text gets its room back.
        const without = ids.reduce((current, id) => removeSlideImage(current, id) ?? current, slide)
        onChange({
          ...without,
          elements: (without.elements ?? []).filter((element) => element.type === "image" || !ids.includes(element.id)),
        })
      }}
      toolsHost={toolsHost}
      onImageCrop={(id, crop) => onChange({
        ...slide,
        elements: (slide.elements ?? []).map((element) => element.id === id ? { ...element, crop } : element),
      })}
      onImageReplace={onImageReplace}
      onImageHide={(id) => {
        const updated = hideSlidePicture(slide, id)
        if (updated) onChange(updated)
      }}
      onImageLayer={(id, move) => onChange(movePictureLayer(slide, id, move))}
      onImageRotate={(id, degrees) => {
        const next = rotateClear(slide, id, degrees)
        if (!next) return say("Döndürülen görsel için yer yok. Görseli küçültün ya da “Serbest konum”u seçin.")
        say("")
        onChange(next)
      }}
      onImageDuplicate={(id) => {
        const copyId = `client-new-${crypto.randomUUID()}`
        let updated = duplicatePicture(slide, id, copyId)
        if (!updated) {
          if ((slide.elements?.length ?? 0) >= LIMITS.elementCount) return say("Bu slayta daha fazla öğe eklenemiyor.")
          if (!window.confirm(FREE_POSITION_QUESTION)) return
          updated = duplicatePicture(slide, id, copyId, true)
          if (!updated) return
        }
        onChange(updated)
        onSelectElement(copyId)
      }}
      onImageArrange={(id, arrangement) => {
        const result = arrangePicture(slide, id, arrangement)
        if (!result.fits) return say("Bu yerleşimde metin ve görseller birlikte sığmıyor; slayt değişmedi.")
        say("")
        onChange(result.slide)
      }}
      onImageFree={(id, free) => {
        const next = { ...slide, elements: slide.elements?.map((element) => element.id === id ? { ...element, allowOverlap: free || undefined } : element) }
        const settled = free ? next : settlePicture(next, id)
        if (!settled) return say("Yer olmadığı için görsel serbest konumda kaldı.")
        say("")
        onChange(settled)
      }}
      onImageResolve={(id) => {
        const settled = settlePicture(slide, id)
        if (!settled) return say("Yer kalmıyor. Görseli küçültün, taşıyın ya da “Serbest konum”u seçin.")
        say("")
        onChange(settled)
      }}
      // `slide` is still the one from before the drag here, which is what a refusal returns to.
      onPictureSettled={(moved) => {
        const next = { ...slide, elements: slide.elements?.map((element) => element.id === moved.id ? { ...element, x: moved.x, y: moved.y, width: moved.width, height: moved.height } : element) }
        if (!pictureCollides(next, moved.id)) return say("")
        if (coveredPictures(next, moved.id).length) {
          say("Görseller üst üste bineceği için görsel eski yerine döndü. Üst üste bindirmek için “Serbest konum”u seçin.")
          return onChange(slide)
        }
        const settled = reflowAroundPicture(next, moved.id)
        say(settled ? "Metin görselin yanına kaydırıldı." : "Metne yer kalmadığı için görsel eski yerine döndü. Üst üste bindirmek için “Serbest konum”u seçin.")
        onChange(settled ?? slide)
      }}
      onImageGenerated={(id, imageUrl) => {
        const elements = (slide.elements ?? []).map((element) =>
          element.id === id ? { ...element, imageUrl, imageFallback: false, imageSource: { type: "generated" as const } } : element
        )
        const primaryImage = elements.find((element) => element.type === "image" && !element.hidden)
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
          element.id === id ? { ...element, imageUrl: undefined, imageFallback: true, imageSource: { type: "fallback" as const } } : element
        )
        const primaryImage = elements.find((element) => element.type === "image" && !element.hidden)
        onChange({ ...slide, elements, imageUrl: primaryImage?.imageUrl })
      }}
      enableImageGeneration={generateImages}
      showGrid={showGrid}
      snapToGrid={snapToGrid}
      className="rounded-xl shadow-2xl"
    />
    {notice?.slideId === slide.id ? <p role="status" data-picture-notice className="absolute inset-x-2 bottom-2 z-50 rounded-lg bg-warning-soft px-3 py-1.5 text-center text-xs font-medium text-warning">{notice.text}</p> : null}
    </>
  )
}
