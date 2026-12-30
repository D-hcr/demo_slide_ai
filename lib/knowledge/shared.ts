/** Rules the browser and the server share for uploads and source citations. */

export const DOCUMENT_EXTENSIONS = ["pdf", "docx", "pptx", "txt", "md", "markdown"] as const
export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp"] as const

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024

const acceptList = (extensions: readonly string[]) => extensions.map((extension) => `.${extension}`).join(",")
export const UPLOAD_ACCEPT = acceptList([...DOCUMENT_EXTENSIONS, ...IMAGE_EXTENSIONS])
export const DOCUMENT_ACCEPT = acceptList(DOCUMENT_EXTENSIONS)
export const IMAGE_ACCEPT = acceptList(IMAGE_EXTENSIONS)

/** A picture belongs to a slide, so there has to be a presentation first. */
export const PICTURE_NEEDS_PRESENTATION = "Görsel eklemek için önce sunumu oluşturun."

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

/** Why a file cannot become a picture on a slide, or null. The server checks the bytes again. */
export function pictureProblem(file: { name: string; size: number; type?: string }) {
  if (uploadKind(file.name) !== "image") return "Yalnızca PNG, JPG, JPEG veya WEBP görsel yükleyebilirsiniz."
  if (file.type && !/^image\/(?:png|jpeg|webp)$/.test(file.type)) return "Dosyanın türü uzantısıyla uyuşmuyor."
  return uploadProblem(file)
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

const PLACE = "(?:sayfa|page|slayt|slide|s\\.|p\\.)\\s*\\d+(?:\\s*[-–]\\s*\\d+)?"
const FILE = "\\.(?:pdf|docx|pptx|txt|markdown|md)(?![\\p{L}\\p{N}])"
const NUMBERED = "(?:sources?|kaynak(?:lar)?|src)"
const SOURCE_MARKERS = [
  // "[Kaynak: dosya.pdf, sayfa 3]"
  /\[\s*(?:Kaynak|Source)\s*:[^\]\n]*\]?/giu,
  // "(source 1)", "[Kaynak 2, 3]"
  new RegExp(`[(\\[]\\s*${NUMBERED}\\s*[:#]?\\s*\\d+(?:\\s*(?:,|;|&|-|–|ve|and)\\s*(?:${NUMBERED}\\s*)?\\d+)*\\s*[)\\]]`, "giu"),
  // "(rapor.pdf)", "(yıllık rapor.pdf, sayfa 4)"
  new RegExp(`[(\\[][^()\\[\\]\\n]{0,160}?${FILE}(?:\\s*[,;–-]\\s*${PLACE})?\\s*[)\\]]`, "giu"),
  // "rapor.pdf sayfa 4"
  new RegExp(`(?:[-–—|]\\s*)?(?:${NUMBERED}\\s*:\\s*)?[^\\s()\\[\\]]+${FILE}\\s*[,–-]?\\s*${PLACE}`, "giu"),
  // "(sayfa 4)" and "[1]"
  /\(\s*(?:sayfa|page|s\.|p\.)\s*\d+(?:\s*[-–,]\s*\d+)?\s*\)/giu,
  /\[\s*\d{1,2}(?:\s*,\s*\d{1,2})*\s*\]/gu,
  // "Source 1: …" at the start and "… source 1." at the end
  /^[ \t]*(?:sources?|kaynak)[ \t]*\d+[ \t]*[:–-][ \t]*/gimu,
  /(?:[ \t]*[-–—|,;][ \t]*|[ \t]+)(?<!open )(?<!açık )(?:sources?|kaynak)[ \t]*:?[ \t]*\d+(?:[ \t]*,[ \t]*\d+)*(?=[ \t]*[.!]?[ \t]*$)/gimu,
]

const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * Removes source labels from text meant to be read on a slide or in an answer:
 * citations are written only by the server, beside the text.
 */
export function stripCitations(text: string, fileNames: string[] = []) {
  let cleaned = text
  // Known file names may contain spaces, so they are matched as a whole.
  for (const name of fileNames.filter((value) => /\.\w{2,8}$/.test(value))) {
    cleaned = cleaned.replace(
      new RegExp(`[(\\[]?(?:${NUMBERED}\\s*:\\s*)?${escapePattern(name)}(?:\\s*[,;–-]?\\s*${PLACE})?[)\\]]?`, "giu"),
      "",
    )
  }
  for (const marker of SOURCE_MARKERS) cleaned = cleaned.replace(marker, "")
  if (cleaned === text) return text.trim()
  return cleaned
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([,.;:!?])/g, "$1")
    .replace(/[ \t]*[-–—|,;:]+[ \t]*$/gm, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim()
}
