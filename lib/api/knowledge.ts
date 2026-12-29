/** Browser side of the file endpoints. */
import { uploadKind, type KnowledgeFile } from "@/lib/knowledge/shared"
import { readApiError } from "./clientError"

export type KnowledgeState = {
  available: boolean
  files: KnowledgeFile[]
  search?: { method: "semantic" | "full-text"; configurationError?: string }
}

const base = (deckId: string) => `/api/documents/${encodeURIComponent(deckId)}/knowledge`

export async function listKnowledge(deckId: string, signal?: AbortSignal): Promise<KnowledgeState> {
  const response = await fetch(base(deckId), { cache: "no-store", signal })
  if (!response.ok) throw new Error(await readApiError(response, "Dosya listesi alınamadı."))
  return await response.json() as KnowledgeState
}

export async function deleteKnowledge(deckId: string, fileId: string) {
  const response = await fetch(`${base(deckId)}/${encodeURIComponent(fileId)}`, { method: "DELETE" })
  if (!response.ok) throw new Error(await readApiError(response, "Dosya kaldırılamadı."))
}

const LARGEST_SIDE = 1600
/** Exports embed pictures in the page sent to the PDF renderer, which is size limited. */
const COMFORTABLE_BYTES = 300 * 1024

/** Scales a large picture down before it is uploaded. Returns the file itself when it is already small. */
export async function preparePicture(file: File): Promise<File> {
  if (uploadKind(file.name) !== "image" || typeof createImageBitmap !== "function") return file
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return file
  }
  try {
    const scale = Math.min(1, LARGEST_SIDE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size <= COMFORTABLE_BYTES) return file
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext("2d")
    if (!context) return file
    const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.82))
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    // A PNG may rely on transparency; it stays a PNG while that is small enough.
    let type = "image/png"
    let blob = file.type === "image/png" ? await encode(type) : null
    if (!blob || blob.size > COMFORTABLE_BYTES) {
      type = "image/jpeg"
      context.globalCompositeOperation = "destination-over"
      context.fillStyle = "#ffffff"
      context.fillRect(0, 0, canvas.width, canvas.height)
      blob = await encode(type)
    }
    if (!blob) return file
    const name = file.name.replace(/\.[^.]*$/, type === "image/png" ? ".png" : ".jpg")
    return new File([blob], name, { type })
  } finally {
    bitmap.close()
  }
}

/** XMLHttpRequest because fetch reports no upload progress. */
export function uploadKnowledge(deckId: string, file: File, onProgress?: (percent: number) => void, signal?: AbortSignal) {
  return new Promise<KnowledgeFile>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"))
    const request = new XMLHttpRequest()
    signal?.addEventListener("abort", () => request.abort(), { once: true })
    request.onabort = () => reject(new DOMException("Aborted", "AbortError"))
    request.open("POST", base(deckId))
    request.setRequestHeader("content-type", file.type || "application/octet-stream")
    request.setRequestHeader("x-file-name", encodeURIComponent(file.name))
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(Math.round(event.loaded * 100 / event.total))
    }
    request.onerror = () => reject(new Error("Yükleme başarısız. Bağlantınızı kontrol edin."))
    request.onload = () => {
      let body: { file?: KnowledgeFile; error?: { message?: string } } = {}
      try {
        body = JSON.parse(request.responseText)
      } catch {
        // Reported with the generic message below.
      }
      if (request.status >= 200 && request.status < 300 && body.file) resolve(body.file)
      else reject(new Error(body.error?.message ?? "Dosya yüklenemedi."))
    }
    request.send(file)
  })
}
