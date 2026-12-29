/**
 * The chat-first creation flow. Nothing is sent to the server until the user
 * submits: files are only picked and checked in the browser before that. With
 * files, a hidden draft receives them and the deck is generated from it.
 */
import { extractDeckMeta } from "@/lib/presentation/meta"
import { splitPrompt } from "@/lib/presentation/parsePrompt"
import { uploadKind, uploadProblem, type KnowledgeFile, type KnowledgeKind } from "@/lib/knowledge/shared"
import { LIMITS } from "@/server/validation/limits"
import { readApiError } from "./clientError"
import { buildGenerationRequest, requestPresentation, type GenerationRequest, type GenerationStage, type PresentationForm } from "./generation"
import { deleteKnowledge, listKnowledge, preparePicture, uploadKnowledge } from "./knowledge"

export const DEFAULT_SOURCE_PROMPT = "Bu dokümana göre anlaşılır bir sunum oluştur."

export type SelectedStatus = "selected" | "uploading" | "processing" | "ready" | "failed"

export type SelectedFile = {
  key: string
  file: File
  kind: KnowledgeKind
  /** Content hash, so the same file is not taken twice. */
  fingerprint: string
  status: SelectedStatus
  progress: number
  error?: string
  /** Its record in the draft, once uploaded. */
  remoteId?: string
}

async function fingerprintOf(file: File) {
  if (!globalThis.crypto?.subtle) return `${file.name}:${file.size}`
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer())
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** Checks the picked files and drops repeats; returns what to tell the user. */
export async function selectFiles(current: SelectedFile[], incoming: File[]) {
  const files = [...current]
  const problems: string[] = []
  for (const original of incoming) {
    const file = await preparePicture(original)
    const kind = uploadKind(file.name)
    const problem = uploadProblem(file)
      ?? (kind === "image" && file.type && !file.type.startsWith("image/") ? "Dosyanın içeriği uzantısıyla uyuşmuyor." : null)
    if (problem || !kind) {
      problems.push(`${original.name}: ${problem}`)
      continue
    }
    const fingerprint = await fingerprintOf(file)
    if (files.some((item) => item.fingerprint === fingerprint)) {
      problems.push(`${original.name}: bu dosya zaten eklendi.`)
      continue
    }
    files.push({ key: crypto.randomUUID(), file, kind, fingerprint, status: "selected", progress: 0 })
  }
  return { files, problems }
}

export const hasDocuments = (files: Array<{ kind: KnowledgeKind }>) => files.some((file) => file.kind === "document")

export const modeLabel = (files: Array<{ kind: KnowledgeKind }>) =>
  hasDocuments(files) ? "Kaynaklara dayalı mod" : "Genel bilgi modu"

/** A prompt, or a document that the default command can work from. */
export const canSubmit = (prompt: string, files: Array<{ kind: KnowledgeKind }>) =>
  Boolean(prompt.trim()) || hasDocuments(files)

const SLIDE_COUNT = /(\d{1,2})\s*(?:slayt|slide|sayfalık)/i

/** The generation request for what was typed; fields the user set in the options win. */
export function buildQuickRequest(prompt: string, options: PresentationForm, withDocuments: boolean): GenerationRequest | null {
  const text = (prompt.trim() || (withDocuments ? DEFAULT_SOURCE_PROMPT : "")).slice(0, LIMITS.instructionsCharacters)
  if (!text) return null
  const split = splitPrompt(text)
  const meta = extractDeckMeta(text)
  const wanted = Number(SLIDE_COUNT.exec(text)?.[1])
  const count = wanted
    ? String(Math.min(Math.max(wanted, LIMITS.generatedSlidesMinimum), LIMITS.generatedSlidesMaximum))
    : ""
  const topic = (split?.topic ?? text).slice(0, LIMITS.topicCharacters).trim()
  return buildGenerationRequest({
    ...options,
    topic,
    audience: options.audience || (meta.audience ?? ""),
    tone: options.tone || (meta.tone ?? ""),
    slideCount: options.slideCount || count,
    language: /(?<![\p{L}])(?:ingilizce|english)/iu.test(text.replace(/İ/g, "i")) ? "en" : options.language,
    // The whole request travels along whenever the topic is only a part of it.
    instructions: [text === topic ? "" : text, options.instructions.trim()].filter(Boolean).join("\n").slice(0, LIMITS.instructionsCharacters),
  })
}

export type QuickStage = "upload" | "process" | GenerationStage

export type QuickClient = {
  createDraft(prompt: string, signal: AbortSignal): Promise<string>
  list(draftId: string, signal: AbortSignal): Promise<KnowledgeFile[]>
  upload(draftId: string, file: File, onProgress: (percent: number) => void, signal: AbortSignal): Promise<KnowledgeFile>
  remove(draftId: string, fileId: string): Promise<void>
  generate(request: GenerationRequest, options: { signal: AbortSignal; onStage: (stage: GenerationStage) => void }): Promise<{ id: string }>
  pause(signal: AbortSignal): Promise<void>
}

const POLL_MS = 1_500
const POLL_LIMIT = 200

export const browserClient: QuickClient = {
  async createDraft(prompt, signal) {
    const response = await fetch("/api/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt }),
      signal,
    })
    if (!response.ok) throw new Error(await readApiError(response, "Yükleme başlatılamadı."))
    return (await response.json() as { id: string }).id
  },
  async list(draftId, signal) {
    const state = await listKnowledge(draftId, signal)
    if (!state.available) throw new Error("Doküman özellikleri henüz etkin değil: veritabanı migration'ı uygulanmamış.")
    return state.files
  },
  upload: uploadKnowledge,
  remove: deleteKnowledge,
  generate: (request, options) => requestPresentation(request, options),
  pause: (signal) => new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, POLL_MS)
    signal.addEventListener("abort", () => {
      clearTimeout(timer)
      reject(new DOMException("Aborted", "AbortError"))
    }, { once: true })
  }),
}

export async function createFromChat(args: {
  request: GenerationRequest
  files: SelectedFile[]
  /** Kept across retries, so files already uploaded are not sent again. */
  draftId: string | null
  signal: AbortSignal
  onDraft: (id: string | null) => void
  onFile: (key: string, patch: Partial<SelectedFile>) => void
  onStage: (stage: QuickStage) => void
  client?: QuickClient
}) {
  const client = args.client ?? browserClient
  const { request, signal } = args
  if (!args.files.length) return client.generate(request, { signal, onStage: args.onStage })

  args.onStage("upload")
  let draftId = args.draftId
  let existing: KnowledgeFile[] = []
  if (draftId) {
    try {
      existing = await client.list(draftId, signal)
    } catch (error) {
      if (signal.aborted) throw error
      draftId = null
    }
  }
  if (!draftId) {
    draftId = await client.createDraft(request.instructions ?? request.topic, signal)
    args.onDraft(draftId)
  }

  const files = args.files.map((item) => ({ ...item }))
  const update = (item: SelectedFile, patch: Partial<SelectedFile>) => {
    Object.assign(item, patch)
    args.onFile(item.key, patch)
  }
  for (const item of files) {
    if (existing.some((file) => file.id === item.remoteId && file.status !== "failed")) continue
    update(item, { status: "uploading", progress: 0, error: undefined, remoteId: undefined })
    try {
      const stored = await client.upload(draftId, item.file, (progress) => update(item, { progress }), signal)
      update(item, { status: "processing", progress: 100, remoteId: stored.id })
    } catch (error) {
      if (!signal.aborted) update(item, { status: "failed", error: error instanceof Error ? error.message : "Dosya yüklenemedi." })
      throw error
    }
  }

  args.onStage("process")
  for (let round = 0; ; round += 1) {
    const stored = await client.list(draftId, signal)
    // Only the files still selected may be used as sources.
    const chosen = new Set(files.map((item) => item.remoteId))
    for (const file of stored) if (!chosen.has(file.id)) await client.remove(draftId, file.id)
    for (const item of files) {
      const file = stored.find((entry) => entry.id === item.remoteId)
      if (!file) throw new Error(`“${item.file.name}” yüklenemedi. Yeniden deneyin.`)
      if (file.status === "failed") {
        update(item, { status: "failed", error: file.errorMessage ?? "Dosya işlenemedi." })
      } else {
        update(item, { status: file.status === "ready" ? "ready" : "processing", error: undefined })
      }
    }
    const failed = files.find((item) => item.status === "failed")
    if (failed) throw new Error(`“${failed.file.name}” işlenemedi: ${failed.error} Dosyayı kaldırıp yeniden deneyin.`)
    if (files.every((item) => item.status === "ready")) break
    if (round >= POLL_LIMIT) throw new Error("Dosyaların işlenmesi çok uzun sürdü. Yeniden deneyin.")
    await client.pause(signal)
  }

  return client.generate({ ...request, documentId: draftId }, { signal, onStage: args.onStage })
}
