/** The files of a draft, checked before anything is generated from them. */
import { ApiError } from "@/server/api/errors"
import { isOwnedDraft } from "@/server/documents/drafts"
import { MISSING_TABLES_MESSAGE } from "@/server/knowledge/http"
import * as repository from "@/server/knowledge/repository"

export async function draftSources(userId: string, documentId: string) {
  if (!await isOwnedDraft(userId, documentId)) throw new ApiError("NOT_FOUND", 404, "Resource not found.")
  let records: repository.FileRecord[]
  try {
    records = await repository.listFiles({ userId, documentId })
  } catch (error) {
    if (repository.isMissingTable(error)) throw new ApiError("SERVICE_UNAVAILABLE", 503, MISSING_TABLES_MESSAGE)
    throw error
  }
  const files = records.map((record) => repository.toKnowledgeFile(record))
  if (files.some((file) => file.status === "processing" || file.status === "uploading")) {
    throw new ApiError("CONFLICT", 409, "Dosyalarınız hâlâ işleniyor. “Hazır” olduklarında yeniden deneyin.")
  }
  const documents = files.filter((file) => file.kind === "document")
  const ready = documents.some((file) => file.status === "ready")
  if (documents.length && !ready) {
    throw new ApiError("VALIDATION_ERROR", 400, "Yüklediğiniz dokümanlar işlenemedi. Dosyayı kaldırıp yeniden yükleyin.")
  }
  return { hasDocuments: ready, images: files.filter((file) => file.kind === "image" && file.status === "ready") }
}
