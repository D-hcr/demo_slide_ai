"use client"

import { useState } from "react"
import ColorField from "@/components/ui/ColorField"
import Popover from "@/components/ui/Popover"
import Select, { type SelectOption } from "@/components/ui/Select"
import { THEME_FONT_KEYS, THEME_FONTS } from "@/lib/theme/customTheme"
import {
  applyFormat,
  commonValue,
  fitBoxes,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  selectedTextElements,
  setFontSize,
} from "@/lib/presentation/formatting"
import { resolveSlideVisuals } from "@/lib/presentation/theming"
import type { PresentationElement, Slide, SlideTheme } from "@/types/slide"

const ALIGNMENTS = [
  ["left", "Sola hizala", "M3 6h18M3 12h12M3 18h16"],
  ["center", "Ortala", "M3 6h18M6 12h12M4 18h16"],
  ["right", "Sağa hizala", "M3 6h18M9 12h12M5 18h16"],
] as const

const MIXED = "__mixed"

/** Keeps the value an element already has selectable even when it is not one of the presets. */
function withCurrent(options: SelectOption[], value: number | undefined): SelectOption[] {
  if (value === undefined || options.some((option) => Number(option.value) === value)) return options
  return [...options, { value: String(value), label: String(value) }].sort((left, right) => Number(left.value) - Number(right.value))
}

function SizeInput({ value, onCommit }: { value: number | undefined; onCommit: (size: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const size = Number(draft)
    if (draft !== null && draft.trim() && Number.isFinite(size)) onCommit(size)
    setDraft(null)
  }
  return (
    <input
      aria-label="Yazı boyutu"
      title={`Yazı boyutu (${FONT_SIZE_MIN}–${FONT_SIZE_MAX})`}
      inputMode="numeric"
      value={draft ?? (value === undefined ? "" : String(value))}
      placeholder="—"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit()
        if (event.key === "Escape") setDraft(null)
      }}
      className="h-7 w-10 rounded-lg border border-line bg-surface text-center text-xs text-ink"
    />
  )
}

function Swatch({ color }: { color: string | undefined }) {
  return (
    <span
      aria-hidden="true"
      className="h-1.5 w-5 rounded-full ring-1 ring-line-strong"
      style={{ background: color ?? "repeating-linear-gradient(45deg, #94a3b8 0 2px, transparent 2px 4px)" }}
    />
  )
}

function ColorPanel({
  label,
  value,
  swatches,
  clearLabel,
  onChange,
}: {
  label: string
  value: string | undefined
  swatches: string[]
  clearLabel: string
  onChange: (value: string | undefined) => void
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${label}: tema renkleri`}>
        {swatches.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={color}
            aria-pressed={color === value}
            title={color}
            onClick={() => onChange(color)}
            className={`h-6 w-6 rounded-full ring-1 ${color === value ? "ring-2 ring-accent" : "ring-line-strong"}`}
            style={{ background: color }}
          />
        ))}
      </div>
      <ColorField label={label} value={value ?? "#000000"} onChange={onChange} />
      <button type="button" className="ui-btn w-full" onClick={() => onChange(undefined)}>{clearLabel}</button>
    </div>
  )
}

/** The top bar while text is selected: it changes the selected elements and nothing else. */
export default function FormatToolbar({
  slide,
  theme,
  selectedIds,
  onChange,
  onClear,
}: {
  slide: Slide
  theme: SlideTheme
  selectedIds: readonly string[]
  onChange: (slide: Slide) => void
  /** Absent where "Seçimi bırak" is offered beside these tools. */
  onClear?: () => void
}) {
  const stored = selectedTextElements(slide.elements ?? [], selectedIds)
  // What is on screen, including what the theme fills in, is what the controls show.
  const resolved = resolveSlideVisuals(slide, theme).elements
  const shown = selectedTextElements(resolved, selectedIds)
  if (!stored.length) return null

  const ids = stored.map((element) => element.id)
  const apply = (patch: Partial<PresentationElement>) => onChange(applyFormat(slide, ids, patch))
  const size = commonValue(shown, (element) => element.fontSize)
  const color = commonValue(shown, (element) => element.color)
  const bold = shown.every((element) => (element.fontWeight ?? 500) >= 700)
  const italic = stored.every((element) => element.italic)
  const underline = stored.every((element) => element.underline)
  const family = commonValue(stored, (element) => element.fontFamily ?? "")
  const alignment = commonValue(shown, (element) => element.alignment ?? "left")
  const lineHeight = commonValue(shown, (element) => element.lineHeight ?? 1.2)
  const letterSpacing = commonValue(shown, (element) => element.letterSpacing ?? 0)
  const opacity = commonValue(stored, (element) => Math.round((element.opacity ?? 1) * 100))
  const listStyle = commonValue(stored, (element) => element.listStyle ?? "disc")
  const background = commonValue(stored, (element) => element.backgroundColor)
  const highlight = commonValue(stored, (element) => element.highlightColor)
  const borderColor = commonValue(stored, (element) => element.border?.color)
  const borderWidth = commonValue(stored, (element) => element.border?.width ?? 0)

  const tokens = theme.tokens
  const swatches = [...new Set([
    tokens.primaryText,
    tokens.secondaryText,
    tokens.accent,
    tokens.accentSecondary,
    tokens.accentTertiary,
    tokens.highlight,
    tokens.accentSoft,
    "#ffffff",
  ].filter((value): value is string => /^#[0-9a-fA-F]{6}$/.test(value ?? "")))]

  const toggle = "ui-btn !h-7 !w-7 !px-0"
  const changeSize = (next: number | { step: number }) => onChange(setFontSize(slide, ids, resolved, next))

  return (
    <div role="group" aria-label="Metin biçimlendirme" className="flex w-full flex-wrap items-center gap-x-1 gap-y-2">
      <Select
        aria-label="Yazı tipi"
        className="!w-28"
        value={family ?? MIXED}
        options={[{ value: "", label: "Tema yazı tipi" }, ...THEME_FONT_KEYS.map((font) => ({ value: THEME_FONTS[font].css, label: THEME_FONTS[font].label }))]}
        onChange={(value) => apply({ fontFamily: value || undefined })}
      />
      <span className="flex items-center gap-0.5">
        <button type="button" className={toggle} aria-label="Yazıyı küçült" title="Yazıyı küçült" onClick={() => changeSize({ step: -2 })}>A−</button>
        <SizeInput value={size} onCommit={changeSize} />
        <button type="button" className={toggle} aria-label="Yazıyı büyüt" title="Yazıyı büyüt" onClick={() => changeSize({ step: 2 })}>A+</button>
      </span>
      <button type="button" className={`${toggle} font-bold`} aria-label="Kalın" title="Kalın" aria-pressed={bold} onClick={() => apply({ fontWeight: bold ? 400 : 700 })}>B</button>
      <button type="button" className={`${toggle} italic`} aria-label="İtalik" title="İtalik" aria-pressed={italic} onClick={() => apply({ italic: !italic })}>I</button>
      <button type="button" className={`${toggle} underline`} aria-label="Altı çizili" title="Altı çizili" aria-pressed={underline} onClick={() => apply({ underline: !underline })}>U</button>

      <Popover label="Yazı rengi" trigger={<span className="flex flex-col items-center leading-none"><span className="font-semibold">A</span><Swatch color={color} /></span>} className={toggle}>
        <ColorPanel label="Yazı rengi" value={color} swatches={swatches} clearLabel="Tema rengi" onChange={(value) => apply({ color: value })} />
      </Popover>
      <Popover label="Vurgulama rengi" trigger={<span className="flex flex-col items-center leading-none"><span className="text-[11px]">ab</span><Swatch color={highlight} /></span>} className={toggle}>
        <ColorPanel label="Vurgulama rengi" value={highlight} swatches={swatches} clearLabel="Vurgulama yok" onChange={(value) => apply({ highlightColor: value })} />
      </Popover>

      <span className="flex items-center gap-0.5" role="group" aria-label="Hizalama">
        {ALIGNMENTS.map(([value, label, path]) => (
          <button key={value} type="button" className={toggle} aria-label={label} title={label} aria-pressed={alignment === value} onClick={() => apply({ alignment: value })}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d={path} /></svg>
          </button>
        ))}
      </span>

      <Select
        aria-label="Satır aralığı"
        className="!w-[4.5rem]"
        value={lineHeight === undefined ? MIXED : String(lineHeight)}
        options={withCurrent(["1", "1.15", "1.35", "1.5", "1.75", "2"].map((value) => ({ value, label: value })), lineHeight)}
        onChange={(value) => apply({ lineHeight: Number(value) })}
      />
      <Select
        aria-label="Harf aralığı"
        className="!w-24"
        value={letterSpacing === undefined ? MIXED : String(letterSpacing)}
        options={withCurrent([["-0.02", "Sıkı"], ["0", "Normal aralık"], ["0.02", "Açık"], ["0.05", "Geniş"], ["0.1", "Çok geniş"]].map(([value, label]) => ({ value, label })), letterSpacing)}
        onChange={(value) => apply({ letterSpacing: Number(value) })}
      />
      {stored.some((element) => element.type === "list") ? (
        <Select
          aria-label="Madde stili"
          className="!w-24"
          value={listStyle ?? MIXED}
          options={[{ value: "disc", label: "● Nokta" }, { value: "circle", label: "○ Halka" }, { value: "square", label: "■ Kare" }, { value: "number", label: "1. Numara" }, { value: "none", label: "İşaretsiz" }]}
          onChange={(value) => apply({ listStyle: value as PresentationElement["listStyle"] })}
        />
      ) : null}

      <Popover label="Kutu arka planı" trigger={<span className="flex flex-col items-center leading-none"><span className="text-[11px]">▣</span><Swatch color={background} /></span>} className={toggle}>
        <ColorPanel label="Kutu arka planı" value={background} swatches={swatches} clearLabel="Arka plan yok" onChange={(value) => apply({ backgroundColor: value })} />
      </Popover>
      <Popover label="Kenarlık" trigger={<span className="flex flex-col items-center leading-none"><span className="text-[11px]">▢</span><Swatch color={borderWidth ? borderColor : undefined} /></span>} className={toggle} height={380}>
        <div className="space-y-2">
            <Select
              aria-label="Kenarlık kalınlığı"
              value={borderWidth === undefined ? MIXED : String(borderWidth)}
              options={withCurrent([["0", "Kenarlık yok"], ["1", "1 px"], ["2", "2 px"], ["4", "4 px"], ["8", "8 px"]].map(([value, label]) => ({ value, label })), borderWidth)}
              onChange={(value) => apply({ border: Number(value) ? { color: borderColor ?? tokens.accent, width: Number(value), style: "solid" } : undefined })}
            />
            <ColorPanel label="Kenarlık rengi" value={borderColor} swatches={swatches} clearLabel="Kenarlığı kaldır" onChange={(value) => apply({ border: value ? { color: value, width: borderWidth || 2, style: "solid" } : undefined })} />
        </div>
      </Popover>
      <Select
        aria-label="Opaklık"
        className="!w-[4.5rem]"
        value={opacity === undefined ? MIXED : String(opacity)}
        options={withCurrent(["100", "85", "70", "50", "30"].map((value) => ({ value, label: `%${value}` })), opacity)}
        onChange={(value) => apply({ opacity: Number(value) / 100 })}
      />
      <button type="button" className="ui-btn" title="Metne sığmayan kutuları aşağı doğru büyütür" onClick={() => onChange(fitBoxes(slide, ids, resolved))}>Kutuyu büyüt</button>
      {stored.length > 1 ? <span className="text-xs font-medium text-accent-ink" title={`${stored.length} metin seçili`}>{stored.length} seçili</span> : null}
      {onClear ? <button type="button" className="ui-btn" onClick={onClear}>Seçimi bırak</button> : null}
    </div>
  )
}
