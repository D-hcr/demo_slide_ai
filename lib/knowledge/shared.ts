/** Rules the browser and the server share for uploads and source citations. */

export const DOCUMENT_EXTENSIONS = ["pdf", "docx", "pptx", "txt", "md", "markdown"] as const
export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp"] as const

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024

export const UPLOAD_ACCEPT = [...DOCUMENT_EXTENSIONS, ...IMAGE_EXTENSIONS].map((extension) => `.${extension}`).join(",")

export type KnowledgeKind = "document" | "image"
export type KnowledgeStatus = "uploading" | "processing" | "ready" | "failed"
export type SourceMode = "sources" | "general"

export type KnowledgeFile = {
  id: string
  kind: KnowledgeKind
  fileName: string
  mimeType: string
  fileSize: number
  status: KnowledgeStatus
  errorMessage?: string
  /** Where an uploaded picture is served to its owner. */
  url?: string
  createdAt: string
}

export function extensionOf(fileName: string) {
  const dot = fileName.lastIndexOf(".")
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : ""
}

export function uploadKind(fileName: string): KnowledgeKind | null {
  const extension = extensionOf(fileName)
  if ((DOCUMENT_EXTENSIONS as readonly string[]).includes(extension)) return "document"
  if ((IMAGE_EXTENSIONS as readonly string[]).includes(extension)) return "image"
  return null
}

/** A message for the person, or null when the file may be sent. */
export function uploadProblem(file: { name: string; size: number }) {
  const kind = uploadKind(file.name)
  if (!kind) return "Bu dosya türü desteklenmiyor. PDF, DOCX, PPTX, TXT, Markdown, PNG, JPG veya WEBP yükleyin."
  if (file.size === 0) return "Dosya boş."
  const limit = kind === "image" ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES
  if (file.size > limit) return `Dosya çok büyük; en fazla ${limit / 1024 / 1024} MB olabilir.`
  return null
}

// ---- Uploaded pictures ----------------------------------------------------

/** The only relative picture address a slide may hold. */
export const ASSET_URL_PATTERN = /^\/api\/assets\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const assetUrl = (id: string) => `/api/assets/${id}`

export function assetIdFrom(url: string | undefined | null) {
  return url && ASSET_URL_PATTERN.test(url) ? url.slice("/api/assets/".length) : null
}

// ---- Citations ------------------------------------------------------------

export type CitationSource = {
  fileName: string
  page?: number | null
  slide?: number | null
  heading?: string | null
}

export function sourceLocation(source: CitationSource) {
  if (source.page) return `sayfa ${source.page}`
  if (source.slide) return `slayt ${source.slide}`
  const heading = source.heading?.replace(/[[\]\r\n]+/g, " ").trim()
  return heading ? `bölüm: ${heading.slice(0, 80)}` : ""
}

export function formatCitation(source: CitationSource) {
  const location = sourceLocation(source)
  // Uploaded names are normalised without brackets, so the marker cannot be broken by one.
  return `[Kaynak: ${source.fileName.replace(/[[\]\r\n]+/g, " ")}${location ? `, ${location}` : ""}]`
}

export type MessagePart =
  | { type: "text"; text: string }
  | { type: "citation"; label: string; fileName: string; location: string }

const CITATION = /\[Kaynak: ([^\]\n]+?)(?:, ((?:sayfa|slayt) \d+|bölüm: [^\]\n]+))?\]/g

/** Splits an assistant message into plain text and the sources it cites. */
export function parseCitations(content: string): MessagePart[] {
  const parts: MessagePart[] = []
  let last = 0
  for (const match of content.matchAll(CITATION)) {
    if (match.index > last) parts.push({ type: "text", text: content.slice(last, match.index) })
    parts.push({ type: "citation", label: match[0].slice(1, -1), fileName: match[1], location: match[2] ?? "" })
    last = match.index + match[0].length
  }
  if (last < content.length) parts.push({ type: "text", text: content.slice(last) })
  return parts
}

/** Removes citation markers a model wrote itself; only the server adds them. */
export function stripCitations(text: string) {
  return text.replace(/\[\s*(?:Kaynak|Source)\s*:[^\]\n]*\]?/gi, "").replace(/[ \t]+\n/g, "\n").trim()
}
