/** Decides what an upload really is. The name and declared type are only claims. */
import { extensionOf, MAX_DOCUMENT_BYTES, MAX_IMAGE_BYTES, uploadKind, type KnowledgeKind } from "@/lib/knowledge/shared"
import { ApiError } from "@/server/api/errors"
import { KNOWLEDGE_LIMITS } from "./limits"
import type { DocumentFormat } from "./extract"
import { decodeText } from "./extract"
import { openZip } from "./zip"
import { inspectImage } from "./image"

export function normalizeFileName(raw: string) {
  const base = raw.split(/[\\/]+/).pop() ?? ""
  const cleaned = base
    .normalize("NFC")
    // Control and direction-override characters can disguise an extension.
    .replace(/[\p{Cc}\p{Cf}]+/gu, "")
    .replace(/[[\]<>:"|?*`]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "")
  if (!cleaned) return "dosya"
  if (cleaned.length <= KNOWLEDGE_LIMITS.fileNameCharacters) return cleaned
  const extension = extensionOf(cleaned)
  const suffix = extension ? `.${extension}` : ""
  return `${cleaned.slice(0, KNOWLEDGE_LIMITS.fileNameCharacters - suffix.length)}${suffix}`
}

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
}

/** Browsers differ for text files; anything else must match or be generic. */
function acceptsDeclared(extension: string, declared: string) {
  if (!declared || declared === "application/octet-stream" || declared === MIME[extension]) return true
  if (["txt", "md", "markdown"].includes(extension)) return declared.startsWith("text/") && declared !== "text/html"
  return false
}

export type ValidatedUpload =
  | { kind: "document"; format: DocumentFormat; mimeType: string }
  | { kind: "image"; mimeType: string }

const reject = (message: string) => new ApiError("UNSUPPORTED_MEDIA_TYPE", 415, message)

export function maximumBytes(kind: KnowledgeKind) {
  return kind === "image" ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES
}

export async function validateUpload(fileName: string, declaredMime: string, bytes: Uint8Array): Promise<ValidatedUpload> {
  const kind = uploadKind(fileName)
  if (!kind) throw reject("Bu dosya türü desteklenmiyor.")
  if (!bytes.byteLength) throw new ApiError("INVALID_REQUEST", 400, "Dosya boş.")
  if (bytes.byteLength > maximumBytes(kind)) throw new ApiError("PAYLOAD_TOO_LARGE", 413, "Dosya boyutu sınırı aşılıyor.")
  const extension = extensionOf(fileName)
  const declared = declaredMime.split(";", 1)[0].trim().toLowerCase()
  if (!acceptsDeclared(extension, declared)) throw reject("Dosyanın türü uzantısıyla uyuşmuyor.")
  const mimeType = MIME[extension]
  const mismatch = () => reject("Dosyanın içeriği uzantısıyla uyuşmuyor.")

  if (kind === "image") {
    const image = inspectImage(bytes)
    if (!image || image.mimeType !== mimeType) throw mismatch()
    return { kind, mimeType }
  }
  if (extension === "pdf") {
    if (Buffer.from(bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") throw mismatch()
    return { kind, format: "pdf", mimeType }
  }
  if (extension === "docx" || extension === "pptx") {
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw mismatch()
    let zip
    try {
      zip = await openZip(bytes)
    } catch {
      throw mismatch()
    }
    if (!zip.file(extension === "docx" ? "word/document.xml" : "ppt/presentation.xml")) throw mismatch()
    return { kind, format: extension, mimeType }
  }
  try {
    const text = decodeText(bytes)
    if (/^\s*<(!doctype html|html|script|svg)/i.test(text)) throw mismatch()
  } catch {
    throw mismatch()
  }
  return { kind, format: extension === "txt" ? "txt" : "md", mimeType }
}

export function formatFor(fileName: string): DocumentFormat {
  const extension = extensionOf(fileName)
  return extension === "markdown" ? "md" : extension as DocumentFormat
}

export async function sha256Hex(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))
  return Buffer.from(digest).toString("hex")
}
