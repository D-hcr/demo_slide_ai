"use client"

import type { PresentationElement } from "@/types/slide"

type Crop = NonNullable<PresentationElement["crop"]>

const DEFAULT_CROP: Crop = { objectFit: "cover", zoom: 1, focalX: 0.5, focalY: 0.5 }

/** Everyday picture actions, on the picture itself. */
export default function ImageTools({
  box,
  crop = DEFAULT_CROP,
  picking,
  onPickFocal,
  onCrop,
  onPlaceholder,
  onRemove,
  docked = false,
}: {
  box: { x: number; y: number; width: number; height: number }
  crop?: Crop
  /** True while the next click on the picture chooses the focal point. */
  picking: boolean
  onPickFocal: (picking: boolean) => void
  onCrop: (crop: Crop) => void
  onPlaceholder: () => void
  onRemove: () => void
  /** Below the slide, where the tools cover nothing however small the canvas is. */
  docked?: boolean
}) {
  const zoom = (delta: number) => onCrop({ ...crop, zoom: Math.min(4, Math.max(1, Math.round((crop.zoom + delta) * 100) / 100)) })
  const button = "ui-btn !px-2 !py-1"

  return (
    <div
      role="toolbar"
      aria-label="Görsel araçları"
      className={docked ? "ui-card mt-2 flex flex-wrap justify-center gap-1 p-1" : "ui-card absolute z-40 flex min-w-56 flex-wrap justify-center gap-1 p-1 shadow-lg"}
      style={docked ? undefined : {
        // Inside the picture, above its resize handle, and never past the right side of the slide.
        right: `${Math.max(0, 1 - box.x - box.width) * 100}%`,
        bottom: `calc(${Math.max(0, 1 - box.y - box.height) * 100}% + 24px)`,
        maxWidth: `${Math.min(100, Math.max(box.width, 0.5) * 100)}%`,
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button type="button" className={button} aria-pressed={crop.objectFit === "contain"} title="Kırpma: doldur / sığdır" onClick={() => onCrop({ ...crop, objectFit: crop.objectFit === "cover" ? "contain" : "cover" })}>
        {crop.objectFit === "cover" ? "Kırp: Doldur" : "Kırp: Sığdır"}
      </button>
      <button type="button" className={button} aria-label="Uzaklaştır" disabled={crop.zoom <= 1} onClick={() => zoom(-0.25)}>Zoom −</button>
      <button type="button" className={button} aria-label="Yakınlaştır" disabled={crop.zoom >= 4} onClick={() => zoom(0.25)}>Zoom +</button>
      <button type="button" className={button} aria-pressed={picking} title="Sonra görselde odaklanacak noktaya tıklayın" onClick={() => onPickFocal(!picking)}>
        {picking ? "Görselde noktaya tıklayın" : "Odak noktası"}
      </button>
      <button type="button" className={button} onClick={onPlaceholder}>Placeholder kullan</button>
      <button type="button" className="ui-btn-danger !px-2 !py-1" onClick={onRemove}>Görseli kaldır</button>
    </div>
  )
}
