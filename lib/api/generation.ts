/** Client for POST /api/generate with real progress events. */
import { customThemeIdFrom } from "@/lib/theme/themeChoices"
export type GenerationStage = "plan" | "slides" | "images"

export type GenerationRequest = {
  topic: string
  audience?: string
  tone?: string
  language?: "tr" | "en"
  slideCount?: number
  themeName?: string
  customThemeId?: string
  visualStyle?: string
  instructions?: string
  /** A draft holding the files the deck is built from. */
  documentId?: string
}

export class GenerationError extends Error {
  constructor(message: string, readonly retryAfterSeconds?: number) {
    super(message)
    this.name = "GenerationError"
  }
}

function errorFrom(value: unknown, fallback: string) {
  const error = typeof value === "object" && value !== null
    ? value as { message?: unknown; retryAfterSeconds?: unknown }
    : {}
  return new GenerationError(
    typeof error.message === "string" && error.message ? error.message : fallback,
    typeof error.retryAfterSeconds === "number" ? error.retryAfterSeconds : undefined,
  )
}

export async function requestPresentation(
  input: GenerationRequest,
  options: { signal?: AbortSignal; onStage?: (stage: GenerationStage) => void; fetcher?: typeof fetch } = {},
): Promise<{ id: string }> {
  const fallback = "Sunum oluşturulamadı. Lütfen tekrar deneyin."
  const fetcher = options.fetcher ?? fetch
  const response = await fetcher("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify(input),
    signal: options.signal,
  })
  if (!response.ok || !response.body) {
    const payload = await response.json().catch(() => null) as { error?: unknown } | null
    throw errorFrom(payload?.error, fallback)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  for (;;) {
    const { value, done } = await reader.read()
    buffer += decoder.decode(value, { stream: !done })
    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""
    for (const line of done ? [...lines, buffer] : lines) {
      if (!line.trim()) continue
      const event = JSON.parse(line) as { type?: string; stage?: GenerationStage; id?: unknown; error?: unknown }
      if (event.type === "stage" && event.stage) options.onStage?.(event.stage)
      if (event.type === "error") throw errorFrom(event.error, fallback)
      if (event.type === "done" && typeof event.id === "string") return { id: event.id }
    }
    if (done) throw new GenerationError("Bağlantı kesildi; sunum oluşturulamadı.")
  }
}

/** What the "new presentation" form holds; every value is the raw control value. */
export type PresentationForm = {
  topic: string
  audience: string
  tone: string
  language: "tr" | "en"
  slideCount: string
  themeName: string
  visualStyle: string
  instructions: string
}

export const EMPTY_PRESENTATION_FORM: PresentationForm = {
  topic: "",
  audience: "",
  tone: "",
  language: "tr",
  slideCount: "",
  themeName: "",
  visualStyle: "",
  instructions: "",
}

/** The form's theme value is a built-in name or `custom:<id>`. */
function themeFields(value: string) {
  const id = customThemeIdFrom(value)
  if (id) return { customThemeId: id }
  return value.trim() ? { themeName: value.trim() } : {}
}

/** Returns null while the form has no topic: nothing may be created without one. */
export function buildGenerationRequest(form: PresentationForm): GenerationRequest | null {
  const topic = form.topic.trim()
  if (!topic) return null
  const optional = (key: "audience" | "tone" | "visualStyle" | "instructions") => {
    const value = form[key].trim()
    return value ? { [key]: value } : {}
  }
  return {
    topic,
    language: form.language,
    ...(form.slideCount ? { slideCount: Number(form.slideCount) } : {}),
    ...optional("audience"),
    ...optional("tone"),
    ...themeFields(form.themeName),
    ...optional("visualStyle"),
    ...optional("instructions"),
  }
}
