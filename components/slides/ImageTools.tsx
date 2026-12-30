"use client"

import Select from "@/components/ui/Select"
import { ARRANGEMENTS, type Arrangement } from "@/lib/presentation/pictureLayout"
import type { LayerMove } from "@/lib/presentation/slideEdits"
import type { PresentationElement } from "@/types/slide"

type Crop = NonNullable<PresentationElement["crop"]>

const DEFAULT_CROP: Crop = { objectFit: "cover", zoom: 1, focalX: 0.5, focalY: 0.5 }

const PLACEMENTS = [
  ...Object.entries(ARRANGEMENTS).map(([value, item]) => ({ value, label: item.label })),
  { value: "free", label: "Serbest konum" },
]

/** Which arrangement the picture's box is in right now, if any. */
export function placementOf(box: { x: number; y: number; width: number; height: number }, free: boolean | undefined) {
  if (free) return "free"
  const near = (left: number, right: number) => Math.abs(left - right) < 0.005
  return Object.entries(ARRANGEMENTS).find(([, { picture }]) =>
    near(picture.x, box.x) && near(picture.y, box.y) && near(picture.width, box.width) && near(picture.height, box.height))?.[0] ?? ""
}

/** Everything that can be done with the selected picture. */
export default function ImageTools({
  box,
  crop = DEFAULT_CROP,
  picking,
  onPickFocal,
  onCrop,
  onReplace,
  onHide,
  onLayer,
  onRemove,
  onRotate,
  onDuplicate,
  onArrange,
  onFree,
  onResolve,
  onClear,
  free,
  collides,
  stacked,
  docked = false,
}: {
  box: { x: number; y: number; width: number; height: number; rotation?: number }
  crop?: Crop
  /** True while the next click on the picture chooses the focal point. */
  picking: boolean
  onPickFocal: (picking: boolean) => void
  onCrop: (crop: Crop) => void
  onReplace?: () => void
  onHide?: () => void
  onLayer?: (move: LayerMove) => void
  onRemove: () => void
  /** Degrees to turn by; 0 sets the picture upright. */
  onRotate?: (degrees: number) => void
  onDuplicate?: () => void
  onArrange?: (arrangement: Arrangement) => void
  onFree?: (free: boolean) => void
  /** Moves the text out from under the picture. */
  onResolve?: () => void
  onClear?: () => void
  /** The person allowed this picture to lie over text. */
  free?: boolean
  /** The picture covers text although that was not chosen. */
  collides?: boolean
  /** The picture covers another picture although that was not chosen. */
  stacked?: boolean
  /** In the toolbar, where the tools cover nothing however small the canvas is. */
  docked?: boolean
}) {
  const zoom = (delta: number) => onCrop({ ...crop, zoom: Math.min(4, Math.max(1, Math.round((crop.zoom + delta) * 100) / 100)) })
  const button = "ui-btn !px-2 !py-1"
  // The toolbar is one line, so its buttons carry short texts; the full name stays readable as label and hint.
  const named = (name: string, short: string) => ({ "aria-label": name, title: name, children: docked ? short : name })
  const layers = [["front", "En öne", "⤒"], ["forward", "Bir öne", "↑"], ["backward", "Bir arkaya", "↓"], ["back", "En arkaya", "⤓"]] as const
  const warnings = [
    collides ? { text: "Görsel metnin üstünde", action: "Metni kaydır" } : null,
    stacked ? { text: "Görseller üst üste", action: "Yan yana diz" } : null,
  ].filter((warning) => warning !== null)

  return (
    <div
      role="toolbar"
      aria-label="Görsel araçları"
      className={docked ? "flex w-full flex-wrap items-center gap-x-1 gap-y-2" : "ui-card absolute z-40 flex min-w-56 flex-wrap justify-center gap-1 p-1 shadow-lg"}
      style={docked ? undefined : {
        // Inside the picture, above its resize handle, and never past the right side of the slide.
        right: `${Math.max(0, 1 - box.x - box.width) * 100}%`,
        bottom: `calc(${Math.max(0, 1 - box.y - box.height) * 100}% + 24px)`,
        maxWidth: `${Math.min(100, Math.max(box.width, 0.5) * 100)}%`,
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {onArrange ? (
        <Select
          aria-label="Görsel yerleşimi"
          className={docked ? "!w-36" : "!w-52"}
          value={placementOf(box, free) || "custom"}
          options={placementOf(box, free) ? PLACEMENTS : [{ value: "custom", label: "Yerleşim seç" }, ...PLACEMENTS]}
          onChange={(value) => {
            if (value === "free") onFree?.(true)
            else if (value in ARRANGEMENTS) onArrange(value as Arrangement)
          }}
        />
      ) : null}
      {free && onFree ? <button type="button" className={button} aria-pressed aria-label="Serbest konum açık" title="Serbest konum açık: görsel metnin ve diğer görsellerin üstüne gelebilir. Kapatmak için tıklayın." onClick={() => onFree(false)}>{docked ? "Serbest ✓" : "Serbest konum açık"}</button> : null}
      <button type="button" className={button} aria-pressed={crop.objectFit === "contain"} title="Kırpma: doldur / sığdır" onClick={() => onCrop({ ...crop, objectFit: crop.objectFit === "cover" ? "contain" : "cover" })}>
        {crop.objectFit === "cover" ? "Kırp: Doldur" : "Kırp: Sığdır"}
      </button>
      <span className="flex items-center gap-0.5">
        {docked ? <span aria-hidden="true" className="text-muted">Zoom</span> : null}
        <button type="button" className={button} aria-label="Uzaklaştır" title="Uzaklaştır" disabled={crop.zoom <= 1} onClick={() => zoom(-0.25)}>{docked ? "−" : "Zoom −"}</button>
        <button type="button" className={button} aria-label="Yakınlaştır" title="Yakınlaştır" disabled={crop.zoom >= 4} onClick={() => zoom(0.25)}>{docked ? "+" : "Zoom +"}</button>
      </span>
      <button type="button" className={button} aria-pressed={picking} aria-label="Odak noktası" title="Sonra görselde odaklanacak noktaya tıklayın" onClick={() => onPickFocal(!picking)}>
        {picking ? "Noktaya tıklayın" : docked ? "Odak" : "Odak noktası"}
      </button>
      {onReplace ? <button type="button" className={button} {...named("Görseli değiştir", "Değiştir")} onClick={onReplace} /> : null}
      {onLayer ? (
        <span className="flex items-center gap-0.5" role="group" aria-label="Katman sırası">
          {docked ? <span aria-hidden="true" className="text-muted">Katman</span> : null}
          {layers.map(([move, name, icon]) => <button key={move} type="button" className={button} {...named(name, icon)} onClick={() => onLayer(move)} />)}
        </span>
      ) : null}
      {onRotate ? (
        <span className="flex items-center gap-0.5">
          <button type="button" className={button} aria-label="Sola döndür" title="15° sola döndür" onClick={() => onRotate(-15)}>⟲</button>
          <button type="button" className={button} aria-label="Sağa döndür" title="15° sağa döndür" onClick={() => onRotate(15)}>⟳</button>
          {box.rotation ? <button type="button" className={button} {...named(`Döndürmeyi sıfırla (${box.rotation}°)`, `${box.rotation}° ✕`)} onClick={() => onRotate(0)} /> : null}
        </span>
      ) : null}
      {onDuplicate ? <button type="button" className={button} {...named("Görseli çoğalt", "Çoğalt")} onClick={onDuplicate} /> : null}
      {onHide ? <button type="button" className={button} {...named("Görseli gizle", "Gizle")} onClick={onHide} /> : null}
      <button type="button" className="ui-btn-danger !px-2 !py-1" {...named("Görseli kaldır", "Kaldır")} onClick={onRemove} />
      {onClear ? <button type="button" className={button} onClick={onClear}>Seçimi bırak</button> : null}
      {warnings.map((warning) => (
        // First in the row, so it is seen before it could move out of sight.
        <span key={warning.action} role="alert" title={warning.text} className="order-first flex items-center gap-1 rounded-full bg-warning-soft px-2 text-xs font-semibold text-warning">
          <span className={docked ? "sr-only" : ""}>{warning.text}</span>
          {onResolve ? <button type="button" className={button} title={warning.text} onClick={onResolve}>{docked ? `⚠ ${warning.action}` : warning.action}</button> : null}
        </span>
      ))}
    </div>
  )
}
