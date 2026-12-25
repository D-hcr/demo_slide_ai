"use client"

import { useState } from "react"
import ColorField from "@/components/ui/ColorField"
import Select from "@/components/ui/Select"
import { createTheme, updateTheme } from "@/lib/api/themes"
import { getThemeByName } from "@/lib/slideThemes"
import {
  buildSlideTheme,
  completeThemeInput,
  DEFAULT_CUSTOM_THEME,
  PALETTE_FIELDS,
  THEME_FONT_KEYS,
  THEME_FONTS,
  themeContrast,
  themeInputFrom,
} from "@/lib/theme/customTheme"
import type { CustomTheme, CustomThemeInput, SlideTheme, ThemeFont } from "@/types/slide"

const NUMBERS = [
  ["typography", "titleSize", "Başlık boyutu", 32, 64, 1],
  ["typography", "bodySize", "Metin boyutu", 16, 30, 1],
  ["typography", "lineHeight", "Satır aralığı", 1.1, 1.8, 0.05],
  ["style", "cardRadius", "Kart köşesi", 0, 40, 1],
  ["style", "spacing", "Boşluk ölçeği", 8, 40, 1],
] as const

/** Edits the colours of the open presentation's theme with a live preview. */
export default function PaletteEditor({
  label,
  theme,
  applied,
  library,
  onPreview,
  onSaved,
  onReset,
}: {
  label: string
  theme: SlideTheme
  /** The user theme the presentation is drawn with, when it is one of theirs. */
  applied?: CustomTheme
  library: CustomTheme[]
  onPreview: (theme: SlideTheme) => void
  onSaved: (theme: CustomTheme, themes: CustomTheme[]) => void
  onReset: () => void
}) {
  const [draft, setDraft] = useState<CustomThemeInput>(() =>
    applied ? completeThemeInput(applied) : themeInputFrom(theme, `${label} paleti`.slice(0, 40)))
  // Saving updates this theme; null creates a new one.
  const [targetId, setTargetId] = useState(() => library.find((entry) => entry.id === applied?.id)?.id ?? null)
  const [details, setDetails] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null)

  function change(next: CustomThemeInput) {
    setDraft(next)
    setMessage(null)
    onPreview(buildSlideTheme(next, theme.name))
  }

  function createNew() {
    setTargetId(null)
    setDetails(true)
    change({ ...draft, name: DEFAULT_CUSTOM_THEME.name })
  }

  function reset() {
    setTargetId(null)
    setDraft(themeInputFrom(getThemeByName("Default"), DEFAULT_CUSTOM_THEME.name))
    setMessage(null)
    onReset()
  }

  async function save() {
    setBusy(true)
    setMessage(null)
    try {
      const input = { ...draft, name: draft.name.trim() }
      const result = targetId ? await updateTheme(targetId, input) : await createTheme(input)
      setTargetId(result.theme.id)
      onSaved(result.theme, result.themes)
      setMessage({ tone: "success", text: "Palet kaydedildi ve sunuma uygulandı." })
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Palet kaydedilemedi." })
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    const text = PALETTE_FIELDS.map(([key, name]) => `${name}: ${draft.colors[key]}`).join("\n")
    try {
      await navigator.clipboard.writeText(text)
      setMessage({ tone: "success", text: "Palet panoya kopyalandı." })
    } catch {
      setMessage({ tone: "error", text: "Panoya kopyalanamadı." })
    }
  }

  const failing = themeContrast(draft.colors).filter((item) => !item.ok)

  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3">
      <label className="block text-xs font-medium text-ink-2">
        Palet adı
        <input className="ui-input mt-1" maxLength={40} value={draft.name} onChange={(event) => change({ ...draft, name: event.target.value })} />
      </label>

      <fieldset>
        <legend className="mb-1.5 text-xs font-semibold text-ink">Renk paleti</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {PALETTE_FIELDS.map(([key, name]) => (
            <ColorField key={key} label={name} value={draft.colors[key]!} onChange={(value) => change({ ...draft, colors: { ...draft.colors, [key]: value } })} />
          ))}
        </div>
      </fieldset>

      {details ? (
        <fieldset className="grid grid-cols-2 gap-2 text-xs text-ink-2">
          <legend className="mb-1.5 text-xs font-semibold text-ink">Yazı ve stil</legend>
          {([["headingFont", "Başlık yazı tipi"], ["bodyFont", "Metin yazı tipi"]] as const).map(([key, name]) => (
            <div key={key}>
              <span className="mb-0.5 block">{name}</span>
              <Select
                aria-label={name}
                value={draft.typography[key]}
                options={THEME_FONT_KEYS.map((font) => ({ value: font, label: THEME_FONTS[font].label }))}
                onChange={(value) => change({ ...draft, typography: { ...draft.typography, [key]: value as ThemeFont } })}
              />
            </div>
          ))}
          {NUMBERS.map(([group, key, name, min, max, step]) => {
            const values = draft[group] as unknown as Record<string, number>
            return (
              <label key={key}>
                <span className="flex justify-between"><span>{name}</span><span className="text-muted">{values[key]}</span></span>
                <input
                  type="range"
                  className="mt-1 w-full accent-(--app-accent)"
                  min={min}
                  max={max}
                  step={step}
                  value={values[key]}
                  onChange={(event) => change({ ...draft, [group]: { ...values, [key]: Number(event.target.value) } })}
                />
              </label>
            )
          })}
          <div>
            <span className="mb-0.5 block">Gölge</span>
            <Select
              aria-label="Gölge"
              value={draft.style.shadow}
              options={[{ value: "none", label: "Yok" }, { value: "soft", label: "Hafif" }, { value: "strong", label: "Belirgin" }]}
              onChange={(value) => change({ ...draft, style: { ...draft.style, shadow: value as CustomThemeInput["style"]["shadow"] } })}
            />
          </div>
        </fieldset>
      ) : null}

      {failing.length ? (
        <p role="alert" className="rounded-lg border border-warning/40 bg-warning-soft px-2 py-1.5 text-xs text-warning">
          Zor okunan eşleşme: {failing.map((item) => item.label).join(", ")}.
        </p>
      ) : null}
      {message ? <p role={message.tone === "error" ? "alert" : "status"} className={`text-xs ${message.tone === "error" ? "text-danger" : "text-success"}`}>{message.text}</p> : null}

      <div className="flex flex-wrap gap-1.5">
        <button type="button" className="ui-btn" onClick={createNew}>Özel tema oluştur</button>
        <button type="button" className="ui-btn-primary" disabled={busy || !draft.name.trim()} aria-busy={busy} onClick={() => void save()}>
          {busy ? "Kaydediliyor…" : "Paleti kaydet"}
        </button>
        <button type="button" className="ui-btn" onClick={() => void copy()}>Paleti kopyala</button>
        <button type="button" className="ui-btn" title="Sunumu varsayılan temaya döndürür" onClick={reset}>Varsayılana dön</button>
      </div>
    </div>
  )
}
