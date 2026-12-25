"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { usePresentations } from "@/components/layout/presentations-context"
import { editorPath } from "@/components/sidebar/navigation"
import {
  buildGenerationRequest,
  EMPTY_PRESENTATION_FORM,
  GenerationError,
  requestPresentation,
  type GenerationStage,
  type PresentationForm,
} from "@/lib/api/generation"
import Select from "@/components/ui/Select"
import { useCustomThemes } from "@/components/theme/useCustomThemes"
import { mergeSplit, splitPrompt } from "@/lib/presentation/parsePrompt"
import { customThemeIdFrom, themeChoices } from "@/lib/theme/themeChoices"
import { LIMITS } from "@/server/validation/limits"

const TONES = ["Kurumsal", "Samimi", "Akademik", "İkna edici", "Sade ve anlaşılır"]
const OWN_TONE = "__own__"

/** Labels for people; the values are what the image prompts receive. */
const VISUAL_STYLES = [
  { value: "photorealistic photography", label: "Fotoğraf" },
  { value: "flat vector illustration", label: "Düz illüstrasyon" },
  { value: "soft 3D render", label: "3D render" },
  { value: "minimal line art", label: "Minimal çizim" },
  { value: "cinematic lighting, editorial", label: "Sinematik" },
]

const STAGES: Array<{ key: GenerationStage | "done"; label: string; hint?: string }> = [
  { key: "plan", label: "Plan hazırlanıyor" },
  { key: "slides", label: "Slaytlar oluşturuluyor" },
  { key: "images", label: "Görseller hazırlanıyor", hint: "Görsel istemleri yazılıyor; görseller editörde yüklenir." },
  { key: "done", label: "Sunum hazır" },
]

export default function NewPresentationComposer({ initialTheme = "", initialTopic = "" }: { initialTheme?: string; initialTopic?: string }) {
  const router = useRouter()
  const { refreshPresentations } = usePresentations()
  const [form, setForm] = useState<PresentationForm>({ ...EMPTY_PRESENTATION_FORM, themeName: initialTheme, topic: initialTopic })
  const { themes: customThemes, loading: themesLoading } = useCustomThemes()
  const [ownTone, setOwnTone] = useState(false)
  /** The form as it was before a pasted request was split, so it can be restored. */
  const [beforeSplit, setBeforeSplit] = useState<PresentationForm | null>(null)
  const [stage, setStage] = useState<GenerationStage | "done" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retryAt, setRetryAt] = useState(0)
  const [retrySeconds, setRetrySeconds] = useState(0)
  const abortRef = useRef<AbortController | null>(null)

  // Leaving the page cancels the job, so no presentation appears behind the user's back.
  useEffect(() => () => abortRef.current?.abort(), [])

  useEffect(() => {
    if (!retryAt) return
    const update = () => {
      const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1_000))
      setRetrySeconds(remaining)
      if (!remaining) setRetryAt(0)
    }
    update()
    const timer = setInterval(update, 250)
    return () => clearInterval(timer)
  }, [retryAt])

  // A theme from the address bar that no longer exists falls back to "automatic".
  const missingTheme = !themesLoading && customThemeIdFrom(form.themeName) !== null
    && !customThemes.some((theme) => theme.id === customThemeIdFrom(form.themeName))
  const request = buildGenerationRequest(missingTheme ? { ...form, themeName: "" } : form)
  const busy = stage !== null
  const set = <Key extends keyof PresentationForm>(key: Key, value: PresentationForm[Key]) =>
    setForm((current) => ({ ...current, [key]: value }))

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!request || abortRef.current || retrySeconds > 0) return
    const controller = new AbortController()
    abortRef.current = controller
    setError(null)
    setStage("plan")
    try {
      const created = await requestPresentation(request, { signal: controller.signal, onStage: setStage })
      setStage("done")
      await refreshPresentations()
      router.push(editorPath(created.id))
    } catch (failure) {
      abortRef.current = null
      setStage(null)
      if (controller.signal.aborted) return
      if (failure instanceof GenerationError && failure.retryAfterSeconds) {
        setRetryAt(Date.now() + failure.retryAfterSeconds * 1_000)
      }
      setError(failure instanceof GenerationError ? failure.message : "Sunum oluşturulamadı. Bağlantınızı kontrol edin.")
    }
  }

  if (busy) {
    const current = STAGES.findIndex((item) => item.key === stage)
    return (
      <div className="app-page flex items-center justify-center">
        <div className="ui-card w-full max-w-md p-8" role="status" aria-live="polite">
          <h1 className="text-lg font-semibold text-ink">Sunumunuz hazırlanıyor</h1>
          <p className="mt-1 truncate text-sm text-muted">{form.topic}</p>
          <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-subtle">
            <div className="h-full rounded-full bg-accent transition-all duration-500" style={{ width: `${((current + 1) / STAGES.length) * 100}%` }} />
          </div>
          <ol className="mt-5 space-y-3">
            {STAGES.map((item, index) => (
              <li key={item.key} className="flex gap-3 text-sm" aria-current={index === current ? "step" : undefined}>
                <span
                  aria-hidden="true"
                  className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-xs ${
                    index < current || stage === "done"
                      ? "border-success bg-success-soft text-success"
                      : index === current ? "animate-pulse border-accent bg-accent-soft text-accent-ink" : "border-line-strong text-muted"
                  }`}
                >
                  {index < current || stage === "done" ? "✓" : index + 1}
                </span>
                <span className={index <= current ? "text-ink" : "text-muted"}>
                  {item.label}
                  {item.hint && index === current ? <span className="block text-xs text-muted">{item.hint}</span> : null}
                </span>
              </li>
            ))}
          </ol>
          {stage !== "done" ? (
            <button type="button" className="ui-btn ui-lg mt-6 w-full" onClick={() => abortRef.current?.abort()}>
              İptal
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  const label = "mb-1 block text-sm font-medium text-ink-2"

  return (
    <div className="app-page">
      <form onSubmit={handleSubmit} className="mx-auto max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Yeni sunum</h1>
        <p className="mt-1 text-sm text-muted">Konuyu yazın; sunum yalnızca “Oluştur” dediğinizde kaydedilir.</p>

        <div className="ui-card mt-5 space-y-5 p-6">
          <div>
            <label htmlFor="new-topic" className={label}>Konu <span className="text-danger" aria-hidden="true">*</span></label>
            <textarea
              id="new-topic"
              autoFocus
              required
              rows={3}
              maxLength={LIMITS.topicCharacters}
              value={form.topic}
              onChange={(event) => set("topic", event.target.value)}
              onPaste={(event) => {
                // Only a paste into an empty box is split; editing stays untouched.
                if (form.topic.trim()) return
                const split = splitPrompt(event.clipboardData.getData("text/plain"))
                if (!split) return
                event.preventDefault()
                setBeforeSplit({ ...form, topic: event.clipboardData.getData("text/plain").slice(0, LIMITS.topicCharacters) })
                setForm(mergeSplit(form, split))
                setOwnTone(Boolean(split.tone) && !TONES.includes(split.tone!))
              }}
              placeholder="Örn: Güneş sistemi ve gezegenlerin özellikleri"
              className="ui-input resize-y"
            />
            {beforeSplit ? (
              <p role="status" className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                Yapıştırdığınız metin alanlara ayrıldı; kontrol edip düzenleyebilirsiniz.
                <button type="button" className="ui-btn" onClick={() => { setForm(beforeSplit); setBeforeSplit(null) }}>Geri al</button>
              </p>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="new-audience" className={label}>Hedef kitle</label>
              <input id="new-audience" className="ui-input" maxLength={LIMITS.audienceCharacters} value={form.audience} onChange={(event) => set("audience", event.target.value)} placeholder="Örn: Ortaokul öğrencileri" />
            </div>
            <div>
              <label htmlFor="new-tone" className={label}>Ton</label>
              <Select
                id="new-tone"
                aria-label="Ton"
                value={ownTone || (form.tone && !TONES.includes(form.tone)) ? OWN_TONE : form.tone}
                options={[
                  { value: "", label: "Otomatik" },
                  ...TONES.map((tone) => ({ value: tone, label: tone })),
                  { value: OWN_TONE, label: "Kendim yazacağım…" },
                ]}
                onChange={(value) => {
                  setOwnTone(value === OWN_TONE)
                  set("tone", value === OWN_TONE ? "" : value)
                }}
              />
              {ownTone || (form.tone && !TONES.includes(form.tone)) ? (
                <input aria-label="Özel ton" className="ui-input mt-2" maxLength={LIMITS.toneCharacters} value={form.tone} onChange={(event) => { setOwnTone(true); set("tone", event.target.value) }} placeholder="Örn: Neşeli ve kısa cümleli" />
              ) : null}
            </div>
            <div>
              <label htmlFor="new-language" className={label}>Dil</label>
              <Select
                id="new-language"
                aria-label="Dil"
                value={form.language}
                options={[{ value: "tr", label: "Türkçe" }, { value: "en", label: "English" }]}
                onChange={(value) => set("language", value === "en" ? "en" : "tr")}
              />
            </div>
            <div>
              <label htmlFor="new-count" className={label}>Slayt sayısı</label>
              <Select
                id="new-count"
                aria-label="Slayt sayısı"
                value={form.slideCount}
                options={[
                  { value: "", label: "Otomatik (8–10)" },
                  ...Array.from({ length: LIMITS.generatedSlidesMaximum - LIMITS.generatedSlidesMinimum + 1 }, (_, index) => LIMITS.generatedSlidesMinimum + index)
                    .map((count) => ({ value: String(count), label: `${count} slayt` })),
                ]}
                onChange={(value) => set("slideCount", value)}
              />
            </div>
          </div>

          <fieldset>
            <legend className={label}>Tema</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[null, ...themeChoices(customThemes)].map((choice) => {
                const theme = choice?.theme
                const value = choice?.key ?? ""
                const selected = form.themeName === value
                return (
                  <label key={value || "auto"} className={`cursor-pointer rounded-lg border p-2 text-xs font-medium text-ink-2 ${selected ? "border-accent ring-2 ring-accent/40" : "border-line hover:border-line-strong"}`}>
                    <input type="radio" name="theme" className="sr-only" checked={selected} onChange={() => set("themeName", value)} />
                    <span
                      aria-hidden="true"
                      className="mb-1.5 flex h-10 items-center gap-1 rounded-md border border-line px-2"
                      style={theme ? { background: theme.tokens.canvasBackground } : undefined}
                    >
                      {theme
                        ? [theme.tokens.primaryText, theme.tokens.accent, theme.tokens.accentSecondary].map((color, index) => (
                          <span key={index} className="h-4 w-4 rounded-full" style={{ background: color }} />
                        ))
                        : <span className="text-muted">Konuya göre</span>}
                    </span>
                    <span className="block truncate">{choice?.label ?? "Otomatik"}</span>
                  </label>
                )
              })}
            </div>
          </fieldset>

          <div>
            <label htmlFor="new-style" className={label}>Görsel stili</label>
            <Select
              id="new-style"
              aria-label="Görsel stili"
              value={form.visualStyle}
              options={[{ value: "", label: "Otomatik" }, ...VISUAL_STYLES]}
              onChange={(value) => set("visualStyle", value)}
            />
          </div>

          <div>
            <label htmlFor="new-instructions" className={label}>Ek talimatlar</label>
            <textarea id="new-instructions" rows={3} className="ui-input resize-y" maxLength={LIMITS.instructionsCharacters} value={form.instructions} onChange={(event) => set("instructions", event.target.value)} placeholder="Örn: Son slaytta üç somut öneri olsun." />
          </div>
        </div>

        {error ? <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="ui-btn ui-lg" onClick={() => router.push("/")}>İptal</button>
          <button type="submit" className="ui-btn-primary ui-lg" disabled={!request || retrySeconds > 0}>
            {retrySeconds > 0 ? `Tekrar dene (${retrySeconds} sn)` : "Oluştur"}
          </button>
        </div>
      </form>
    </div>
  )
}
