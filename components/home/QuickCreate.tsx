"use client"

/**
 * The main screen: one prompt box with attachments. Nothing is saved until the
 * user sends it; the slide editor is a separate, second step.
 */
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import FileRow from "@/components/chat/FileRow"
import ModeSwitch from "@/components/layout/ModeSwitch"
import { usePresentations } from "@/components/layout/presentations-context"
import { useCustomThemes } from "@/components/theme/useCustomThemes"
import Select from "@/components/ui/Select"
import { EMPTY_PRESENTATION_FORM, GenerationError, type PresentationForm } from "@/lib/api/generation"
import { deleteKnowledge } from "@/lib/api/knowledge"
import {
  buildQuickRequest,
  canSubmit,
  createFromChat,
  DEFAULT_SOURCE_PROMPT,
  hasDocuments,
  modeLabel,
  selectFiles,
  type QuickStage,
  type SelectedFile,
} from "@/lib/api/quickCreate"
import { DOCUMENT_ACCEPT, PICTURE_NEEDS_PRESENTATION } from "@/lib/knowledge/shared"
import { asksToAttachThisPicture } from "@/server/ai/commandRouter"
import { customThemeIdFrom, themeChoices } from "@/lib/theme/themeChoices"
import { QUICK_PROMPTS } from "@/lib/ui/quickPrompts"
import { LIMITS } from "@/server/validation/limits"

const TONES = ["Kurumsal", "Samimi", "Akademik", "İkna edici", "Sade ve anlaşılır"]

/** Labels for people; the values are what the image prompts receive. */
const VISUAL_STYLES = [
  { value: "photorealistic photography", label: "Fotoğraf" },
  { value: "flat vector illustration", label: "Düz illüstrasyon" },
  { value: "soft 3D render", label: "3D render" },
  { value: "minimal line art", label: "Minimal çizim" },
  { value: "cinematic lighting, editorial", label: "Sinematik" },
]

const STAGES: Array<{ key: QuickStage; label: string; files?: boolean }> = [
  { key: "upload", label: "Dosyalar yükleniyor", files: true },
  { key: "process", label: "Dosyalar işleniyor", files: true },
  { key: "plan", label: "Plan hazırlanıyor" },
  { key: "slides", label: "Slaytlar oluşturuluyor" },
  { key: "images", label: "Sunum kaydediliyor" },
]

const deadlineAfter = (seconds: number) => Date.now() + seconds * 1_000

export default function QuickCreate({ initialTheme = "", initialTopic = "" }: { initialTheme?: string; initialTopic?: string }) {
  const router = useRouter()
  const { refreshPresentations } = usePresentations()
  const { themes: customThemes, loading: themesLoading } = useCustomThemes()
  const [prompt, setPrompt] = useState(initialTopic)
  const [options, setOptions] = useState<PresentationForm>({ ...EMPTY_PRESENTATION_FORM, themeName: initialTheme })
  const [files, setFiles] = useState<SelectedFile[]>([])
  const [problems, setProblems] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)
  const [stage, setStage] = useState<QuickStage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retryAt, setRetryAt] = useState(0)
  const [retrySeconds, setRetrySeconds] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const draftRef = useRef<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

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

  const busy = stage !== null
  const ready = canSubmit(prompt, files) && retrySeconds === 0
  const set = <Key extends keyof PresentationForm>(key: Key, value: PresentationForm[Key]) =>
    setOptions((current) => ({ ...current, [key]: value }))
  const patchFile = (key: string, patch: Partial<SelectedFile>) =>
    setFiles((list) => list.map((item) => item.key === key ? { ...item, ...patch } : item))

  async function addFiles(incoming: File[]) {
    if (busy || !incoming.length) return
    const selected = await selectFiles(files, incoming)
    setProblems(selected.problems)
    setFiles((current) => [
      ...current,
      ...selected.files.filter((file) => !current.some((item) => item.fingerprint === file.fingerprint)),
    ])
  }

  function removeFile(file: SelectedFile) {
    setFiles((list) => list.filter((item) => item.key !== file.key))
    setError(null)
    // Already uploaded to the draft; a leftover is also removed before generating.
    if (file.remoteId && draftRef.current) void deleteKnowledge(draftRef.current, file.remoteId).catch(() => undefined)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready || abortRef.current) return
    // "Bu görseli … ekle" cannot be carried out before there is a slide to hold it.
    if (asksToAttachThisPicture(prompt)) {
      setError(PICTURE_NEEDS_PRESENTATION)
      return
    }
    // A theme from the address bar that no longer exists falls back to "automatic".
    const missingTheme = !themesLoading && customThemeIdFrom(options.themeName) !== null
      && !customThemes.some((theme) => theme.id === customThemeIdFrom(options.themeName))
    const request = buildQuickRequest(prompt, missingTheme ? { ...options, themeName: "" } : options, hasDocuments(files))
    if (!request) return
    const controller = new AbortController()
    abortRef.current = controller
    setError(null)
    setProblems([])
    setStage(files.length ? "upload" : "plan")
    try {
      const created = await createFromChat({
        request,
        files,
        draftId: draftRef.current,
        signal: controller.signal,
        onDraft: (id) => { draftRef.current = id },
        onFile: patchFile,
        onStage: setStage,
      })
      draftRef.current = null
      await refreshPresentations()
      router.replace(`/?sunum=${encodeURIComponent(created.id)}`)
    } catch (failure) {
      abortRef.current = null
      setStage(null)
      // A file caught mid-way is simply selected again.
      setFiles((list) => list.map((item) => item.status === "uploading" || item.status === "processing"
        ? { ...item, status: "selected", progress: 0 }
        : item))
      if (controller.signal.aborted) return
      if (failure instanceof GenerationError && failure.retryAfterSeconds) {
        setRetryAt(deadlineAfter(failure.retryAfterSeconds))
      }
      setError(failure instanceof Error && failure.name !== "TypeError"
        ? failure.message
        : "Sunum oluşturulamadı. Bağlantınızı kontrol edin.")
    }
  }

  const drag = {
    onDragOver: (event: DragEvent) => {
      if (busy || !event.dataTransfer.types.includes("Files")) return
      event.preventDefault()
      setDragging(true)
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (event: DragEvent) => {
      if (busy || !event.dataTransfer.types.includes("Files")) return
      event.preventDefault()
      setDragging(false)
      void addFiles(Array.from(event.dataTransfer.files))
    },
  }

  const fileList = files.length ? (
    <ul aria-label="Seçilen dosyalar" className="space-y-1 text-xs">
      {files.map((file) => (
        <FileRow key={file.key} name={file.file.name} size={file.file.size} status={file.status} progress={file.progress} error={file.error}>
          {busy ? null : (
            <button type="button" className="ui-btn !px-1.5 !py-0.5" aria-label={`${file.file.name} dosyasını kaldır`} onClick={() => removeFile(file)}>✕</button>
          )}
        </FileRow>
      ))}
    </ul>
  ) : null

  const sourced = hasDocuments(files)
  const mode = (
    <span role="status" className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${sourced ? "bg-accent-soft text-accent-ink" : "bg-subtle text-muted"}`}>
      {modeLabel(files)}
    </span>
  )

  if (busy) {
    const steps = STAGES.filter((item) => files.length || !item.files)
    const current = steps.findIndex((item) => item.key === stage)
    return (
      <div className="app-page flex items-center justify-center">
        <div className="ui-card w-full max-w-md p-8">
          <div role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-lg font-semibold text-ink">Sunumunuz hazırlanıyor</h1>
              {mode}
            </div>
            <ol className="mt-5 space-y-3">
              {steps.map((item, index) => (
                <li key={item.key} className="flex gap-3 text-sm" aria-current={index === current ? "step" : undefined}>
                  <span
                    aria-hidden="true"
                    className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-xs ${
                      index < current
                        ? "border-success bg-success-soft text-success"
                        : index === current ? "animate-pulse border-accent bg-accent-soft text-accent-ink" : "border-line-strong text-muted"
                    }`}
                  >
                    {index < current ? "✓" : index + 1}
                  </span>
                  <span className={index <= current ? "text-ink" : "text-muted"}>{item.label}</span>
                </li>
              ))}
            </ol>
          </div>
          {fileList ? <div className="mt-4">{fileList}</div> : null}
          <button type="button" className="ui-btn ui-lg mt-6 w-full" onClick={() => abortRef.current?.abort()}>İptal</button>
        </div>
      </div>
    )
  }

  const label = "mb-1 block text-sm font-medium text-ink-2"

  return (
    <div className="app-page" {...drag}>
      <div className="mx-auto flex min-h-full max-w-3xl flex-col">
        <div className="flex justify-end"><ModeSwitch mode="quick" /></div>

        <form onSubmit={submit} className="flex flex-1 flex-col justify-center gap-4 py-8">
          <div className="text-center">
            <h1 className="text-3xl font-semibold tracking-tight text-ink">Ne hakkında bir sunum hazırlayalım?</h1>
            <p className="mt-2 text-sm text-muted">Yazın ya da dokümanınızı ekleyin. Sunum yalnızca gönderdiğinizde kaydedilir.</p>
          </div>

          <div className={`ui-card relative p-4 ${dragging ? "!border-accent ring-2 ring-accent/40" : ""}`}>
            <textarea
              aria-label="Sunum isteği"
              autoFocus
              rows={4}
              maxLength={LIMITS.instructionsCharacters}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  event.currentTarget.form?.requestSubmit()
                }
              }}
              placeholder={sourced
                ? `Boş bırakırsanız: “${DEFAULT_SOURCE_PROMPT}”`
                : "Örn: Bu dokümana göre 10 slaytlık Türkçe sunum oluştur."}
              className="w-full resize-none bg-transparent text-base leading-7 text-ink outline-none placeholder:text-muted"
            />

            {fileList ? <div className="mt-2">{fileList}</div> : null}
            {problems.length ? (
              <ul role="alert" className="mt-2 space-y-1 text-xs text-danger">
                {problems.map((problem) => <li key={problem}>{problem}</li>)}
              </ul>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <input
                ref={inputRef}
                type="file"
                multiple
                accept={DOCUMENT_ACCEPT}
                className="hidden"
                onChange={(event) => {
                  const picked = Array.from(event.target.files ?? [])
                  event.target.value = ""
                  void addFiles(picked)
                }}
              />
              <button type="button" className="ui-btn ui-lg" onClick={() => inputRef.current?.click()}>
                <span aria-hidden="true">📎</span> Dosya ekle
              </button>
              <span className="hidden text-xs text-muted sm:inline">veya buraya sürükleyip bırakın · PDF, DOCX, PPTX, TXT, MD</span>
              <span className="ml-auto flex items-center gap-2">
                {mode}
                <button type="submit" className="ui-btn-primary ui-lg" disabled={!ready}>
                  {retrySeconds > 0 ? `Tekrar dene (${retrySeconds} sn)` : "Oluştur"}
                </button>
              </span>
            </div>
            {dragging ? (
              <div className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent-soft/90 text-sm font-semibold text-accent-ink">
                Dosyayı buraya bırakın
              </div>
            ) : null}
          </div>

          {error ? <p role="alert" className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}

          <ul aria-label="Örnek istekler" className="flex flex-wrap justify-center gap-2">
            {QUICK_PROMPTS.map((example) => (
              <li key={example}><button type="button" className="ui-btn" onClick={() => setPrompt(example)}>{example}</button></li>
            ))}
          </ul>

          <details className="rounded-xl border border-line bg-surface px-4 py-2">
            <summary className="cursor-pointer text-sm font-medium text-ink-2">Seçenekler</summary>
            <div className="mt-3 grid gap-4 pb-2 sm:grid-cols-2">
              <div>
                <label htmlFor="quick-audience" className={label}>Hedef kitle</label>
                <input id="quick-audience" className="ui-input" maxLength={LIMITS.audienceCharacters} value={options.audience} onChange={(event) => set("audience", event.target.value)} placeholder="Örn: Yeni başlayanlar" />
              </div>
              <div>
                <label htmlFor="quick-tone" className={label}>Ton</label>
                <Select id="quick-tone" aria-label="Ton" value={options.tone} options={[{ value: "", label: "Otomatik" }, ...TONES.map((tone) => ({ value: tone, label: tone }))]} onChange={(value) => set("tone", value)} />
              </div>
              <div>
                <label htmlFor="quick-language" className={label}>Dil</label>
                <Select id="quick-language" aria-label="Dil" value={options.language} options={[{ value: "tr", label: "Türkçe" }, { value: "en", label: "English" }]} onChange={(value) => set("language", value === "en" ? "en" : "tr")} />
              </div>
              <div>
                <label htmlFor="quick-count" className={label}>Slayt sayısı</label>
                <Select
                  id="quick-count"
                  aria-label="Slayt sayısı"
                  value={options.slideCount}
                  options={[
                    { value: "", label: "Otomatik" },
                    ...Array.from({ length: LIMITS.generatedSlidesMaximum - LIMITS.generatedSlidesMinimum + 1 }, (_, index) => LIMITS.generatedSlidesMinimum + index)
                      .map((count) => ({ value: String(count), label: `${count} slayt` })),
                  ]}
                  onChange={(value) => set("slideCount", value)}
                />
              </div>
              <div>
                <label htmlFor="quick-theme" className={label}>Tema</label>
                <Select
                  id="quick-theme"
                  aria-label="Tema"
                  value={options.themeName}
                  options={[{ value: "", label: "Konuya göre" }, ...themeChoices(customThemes).map((choice) => ({ value: choice.key, label: choice.label }))]}
                  onChange={(value) => set("themeName", value)}
                />
              </div>
              <div>
                <label htmlFor="quick-style" className={label}>Görsel stili</label>
                <Select id="quick-style" aria-label="Görsel stili" value={options.visualStyle} options={[{ value: "", label: "Otomatik" }, ...VISUAL_STYLES]} onChange={(value) => set("visualStyle", value)} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="quick-instructions" className={label}>Ek talimatlar</label>
                <textarea id="quick-instructions" rows={2} className="ui-input resize-y" maxLength={LIMITS.instructionsCharacters} value={options.instructions} onChange={(event) => set("instructions", event.target.value)} />
              </div>
            </div>
          </details>
        </form>
      </div>
    </div>
  )
}
