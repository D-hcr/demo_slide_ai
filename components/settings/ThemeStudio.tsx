"use client"

import { useMemo, useState } from "react"
import SlideCanvas from "@/components/slides/SlideCanvas"
import ColorField from "@/components/ui/ColorField"
import Select from "@/components/ui/Select"
import { useCustomThemes } from "@/components/theme/useCustomThemes"
import { createTheme, deleteTheme, updateTheme } from "@/lib/api/themes"
import { canonicalizeSlide } from "@/lib/presentation/canonical"
import {
  buildSlideTheme,
  completeThemeInput,
  DEFAULT_CUSTOM_THEME,
  PALETTE_FIELDS,
  THEME_FONT_KEYS,
  THEME_FONTS,
  themeContrast,
} from "@/lib/theme/customTheme"
import type { CustomTheme, CustomThemeInput, Slide, ThemeFont } from "@/types/slide"

type Colors = CustomThemeInput["colors"]
type Typography = CustomThemeInput["typography"]
type Style = CustomThemeInput["style"]

const SIZE_FIELDS: Array<[Exclude<keyof Typography, "headingFont" | "bodyFont">, string, number, number, number]> = [
  ["titleSize", "Title size", 32, 64, 1],
  ["subtitleSize", "Subtitle size", 16, 32, 1],
  ["bodySize", "Body size", 16, 30, 1],
  ["lineHeight", "Line height", 1.1, 1.8, 0.05],
  ["fontWeight", "Font weight (başlık)", 400, 900, 100],
  ["letterSpacing", "Letter spacing (em)", -0.03, 0.1, 0.005],
]

const RADIUS_FIELDS: Array<["cardRadius" | "borderRadius" | "spacing", string, number, number]> = [
  ["cardRadius", "Card radius", 0, 40],
  ["borderRadius", "Border radius (görsel)", 0, 48],
  ["spacing", "Spacing", 8, 40],
]

const CHOICE_FIELDS: Array<["shadow" | "imageFrame" | "accentBar" | "divider", string, Array<[string, string]>]> = [
  ["shadow", "Shadow", [["none", "Yok"], ["soft", "Hafif"], ["strong", "Belirgin"]]],
  ["imageFrame", "Image frame", [["none", "Yok"], ["thin", "İnce"], ["thick", "Kalın"]]],
  ["accentBar", "Accent bar", [["none", "Yok"], ["bar", "Çubuk"], ["band", "Sol şerit"], ["duo", "İkili çizgi"], ["dots", "Noktalar"], ["square", "Kare"]]],
  ["divider", "Divider style", [["none", "Yok"], ["line", "İnce çizgi"], ["accent", "Vurgulu çizgi"]]],
]

/** A generated picture, so the image frame and radius can be judged without a network call. */
function sampleImage(colors: Colors) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="520"><rect width="640" height="520" fill="${colors.accentSoft}"/><circle cx="460" cy="150" r="60" fill="${colors.accent}" opacity="0.55"/><path d="M60 430 L260 200 L390 350 L450 290 L580 430 Z" fill="${colors.accent}"/></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function sampleSlide(colors: Colors): Slide {
  const slide = canonicalizeSlide({
    id: "theme-preview",
    type: "content",
    layout: "text-image",
    title: "Örnek slayt başlığı",
    bullets: ["Birinci madde örneği", "İkinci madde biraz daha uzun olabilir", "Üçüncü madde"],
    imagePrompt: "örnek görsel",
  }, (() => {
    let next = 0
    return () => `theme-preview-${next++}`
  })())
  const imageUrl = sampleImage(colors)
  return {
    ...slide,
    imageUrl,
    elements: slide.elements?.map((element) => element.type === "image" ? { ...element, imageUrl } : element),
  }
}

export default function ThemeStudio() {
  const { themes, setThemes, loading, error: loadError } = useCustomThemes()
  const [draft, setDraft] = useState<CustomThemeInput>(DEFAULT_CUSTOM_THEME)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null)

  const theme = useMemo(() => buildSlideTheme(draft), [draft])
  const slide = useMemo(() => sampleSlide(draft.colors), [draft.colors])
  const contrast = themeContrast(draft.colors)
  const failing = contrast.filter((item) => !item.ok)

  const setColor = (key: keyof Colors, value: string) =>
    setDraft((current) => ({ ...current, colors: { ...current.colors, [key]: value } }))
  const setType = <Key extends keyof Typography>(key: Key, value: Typography[Key]) =>
    setDraft((current) => ({ ...current, typography: { ...current.typography, [key]: value } }))
  const setStyle = <Key extends keyof Style>(key: Key, value: Style[Key]) =>
    setDraft((current) => ({ ...current, style: { ...current.style, [key]: value } }))

  function edit(entry: CustomTheme | null) {
    setEditingId(entry?.id ?? null)
    setDraft(entry ? completeThemeInput(entry) : DEFAULT_CUSTOM_THEME)
    setMessage(null)
  }

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      await action()
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "İşlem yapılamadı." })
    } finally {
      setBusy(false)
    }
  }

  const save = () => run(async () => {
    const input = { ...draft, name: draft.name.trim() }
    const result = editingId ? await updateTheme(editingId, input) : await createTheme(input)
    setThemes(result.themes)
    setEditingId(result.theme.id)
    setDraft(completeThemeInput(result.theme))
    setMessage({ tone: "success", text: "Tema kaydedildi. Editördeki tema seçicide görünür." })
  })

  const remove = () => {
    if (!editingId || !window.confirm(`“${draft.name}” teması silinsin mi? Bu temayı kullanan sunumlar görünümünü korur.`)) return
    void run(async () => {
      const result = await deleteTheme(editingId)
      setThemes(result.themes)
      edit(null)
      setMessage({ tone: "success", text: "Tema silindi." })
    })
  }

  const copy = () => {
    setEditingId(null)
    setDraft((current) => ({ ...current, name: `${current.name} (kopya)`.slice(0, 40) }))
    setMessage({ tone: "success", text: "Kopya hazır; kaydedince yeni bir tema olur." })
  }

  const reset = () => {
    setDraft((current) => ({ ...DEFAULT_CUSTOM_THEME, name: current.name }))
    setMessage(null)
  }

  const label = "mb-1 block text-xs font-medium text-ink-2"

  return (
    <section id="tema-studio" aria-labelledby="theme-studio-title" className="ui-card p-6">
      <h2 id="theme-studio-title" className="text-sm font-semibold text-ink">Tema oluştur</h2>
      <p className="mt-1 text-sm text-muted">Slaytlar, küçük resimler, PDF ve PPTX için kendi temanız. Uygulamanın açık/koyu görünümünü değiştirmez.</p>

      <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Temalarım">
        <button type="button" className={editingId === null ? "ui-btn-primary" : "ui-btn"} onClick={() => edit(null)}>+ Yeni tema</button>
        {themes.map((entry) => (
          <button key={entry.id} type="button" aria-pressed={entry.id === editingId} className={entry.id === editingId ? "ui-btn-primary" : "ui-btn"} onClick={() => edit(entry)}>
            <span aria-hidden="true" className="h-3 w-3 rounded-full ring-1 ring-line-strong" style={{ background: entry.colors.accent }} />
            <span className="max-w-40 truncate">{entry.name}</span>
          </button>
        ))}
        {loading ? <span className="text-xs text-muted">Temalar yükleniyor…</span> : null}
        {loadError ? <span className="text-xs text-danger">{loadError}</span> : null}
      </div>

      <div className="mt-5 grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          <div>
            <label htmlFor="theme-name" className={label}>Tema adı</label>
            <input id="theme-name" className="ui-input" maxLength={40} value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} />
          </div>

          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-ink">Renkler</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PALETTE_FIELDS.map(([key, name]) => (
                <ColorField key={key} label={name} value={draft.colors[key]!} onChange={(value) => setColor(key, value)} />
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-ink">Tipografi</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {([["headingFont", "Heading font"], ["bodyFont", "Body font"]] as const).map(([key, name]) => (
                <div key={key}>
                  <label htmlFor={`theme-${key}`} className={label}>{name}</label>
                  <Select id={`theme-${key}`} aria-label={name} value={draft.typography[key]} options={THEME_FONT_KEYS.map((font) => ({ value: font, label: THEME_FONTS[font].label }))} onChange={(value) => setType(key, value as ThemeFont)} />
                </div>
              ))}
              {SIZE_FIELDS.map(([key, name, min, max, step]) => (
                <label key={key} className={label}>
                  <span className="flex justify-between"><span>{name}</span><span className="text-muted">{draft.typography[key]}</span></span>
                  <input type="range" className="mt-1 w-full accent-(--app-accent)" min={min} max={max} step={step} value={draft.typography[key]} onChange={(event) => setType(key, Number(event.target.value))} />
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-ink">Görsel stil</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {RADIUS_FIELDS.map(([key, name, min, max]) => (
                <label key={key} className={label}>
                  <span className="flex justify-between"><span>{name}</span><span className="text-muted">{draft.style[key]}</span></span>
                  <input type="range" className="mt-1 w-full accent-(--app-accent)" min={min} max={max} value={draft.style[key]} onChange={(event) => setStyle(key, Number(event.target.value))} />
                </label>
              ))}
              {CHOICE_FIELDS.map(([key, name, choices]) => (
                <div key={key}>
                  <label htmlFor={`theme-${key}`} className={label}>{name}</label>
                  <Select id={`theme-${key}`} aria-label={name} value={draft.style[key]} options={choices.map(([value, text]) => ({ value, label: text }))} onChange={(value) => setStyle(key, value as never)} />
                </div>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="min-w-0 space-y-4 xl:sticky xl:top-0 xl:self-start">
          <div>
            <div className={label}>Örnek slayt</div>
            <div className="pointer-events-none overflow-hidden rounded-xl border border-line-strong">
              <SlideCanvas slide={slide} theme={theme} />
            </div>
          </div>

          <div>
            <div className={label}>Örnek button ve input</div>
            <div className="flex flex-wrap items-center gap-2 border p-3" style={{ background: theme.tokens.canvasBackground, borderColor: draft.colors.border, borderRadius: draft.style.cardRadius, fontFamily: theme.tokens.bodyFont }}>
              <span className="px-3 py-1.5 text-sm font-semibold" style={{ background: draft.colors.accent, color: draft.colors.surface, borderRadius: draft.style.borderRadius }}>Button</span>
              <span className="border px-3 py-1.5 text-sm" style={{ background: draft.colors.surface, borderColor: draft.colors.border, color: draft.colors.secondaryText, borderRadius: draft.style.borderRadius }}>Input örneği</span>
              <span className="px-2 py-1 text-xs font-medium" style={{ background: draft.colors.accentSoft, color: draft.colors.primaryText, borderRadius: draft.style.borderRadius }}>Accent soft</span>
              {([["success", "Success"], ["warning", "Warning"], ["danger", "Danger"]] as const).map(([key, name]) => (
                <span key={key} className="text-xs font-semibold" style={{ color: draft.colors[key] }}>● {name}</span>
              ))}
            </div>
            <p className="mt-1 text-xs text-muted">Success, Warning ve Danger temayla birlikte saklanır; mevcut slayt düzenlerinde bu renkleri kullanan bir öğe yoktur.</p>
          </div>

          <div>
            <div className={label}>Kontrast kontrolü</div>
            <ul className="space-y-1 text-xs">
              {contrast.map((item) => (
                <li key={item.label} className="flex justify-between gap-3">
                  <span className="text-ink-2">{item.label}</span>
                  <span className={item.ok ? "text-success" : "font-semibold text-danger"}>
                    {item.ratio}:1 {item.ok ? "✓" : `✗ (en az ${item.minimum}:1)`}
                  </span>
                </li>
              ))}
            </ul>
            {failing.length ? <p role="alert" className="mt-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning">Bu renklerle bazı metinler zor okunur. Yine de kaydedebilirsiniz.</p> : null}
          </div>
        </div>
      </div>

      {message ? (
        <p role={message.tone === "error" ? "alert" : "status"} className={`mt-4 rounded-lg px-3 py-2 text-sm ${message.tone === "error" ? "bg-danger-soft text-danger" : "bg-success-soft text-success"}`}>{message.text}</p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="ui-btn-primary ui-lg" disabled={busy || !draft.name.trim()} aria-busy={busy} onClick={() => void save()}>
          {busy ? "Kaydediliyor…" : "Kaydet"}
        </button>
        <button type="button" className="ui-btn ui-lg" disabled={busy} onClick={copy}>Kopyala</button>
        <button type="button" className="ui-btn ui-lg" disabled={busy} onClick={reset}>Varsayılana dön</button>
        <button type="button" className="ui-btn-danger ui-lg ml-auto" disabled={busy || !editingId} onClick={remove}>Sil</button>
      </div>
    </section>
  )
}
