/** Accepts one validated file into a presentation; identical content is stored once. */
import { ApiError } from "@/server/api/errors"
import { normalizeFileName, sha256Hex, validateUpload } from "./files"
import { KNOWLEDGE_LIMITS } from "./limits"
import { logKnowledge } from "./log"
import * as repository from "./repository"
import { blobStore } from "./storage"

export async function acceptUpload(
  scope: repository.Scope,
  input: { fileName: string; declaredMime: string; bytes: Uint8Array },
): Promise<{ record: repository.FileRecord; duplicate: boolean; needsIngest: boolean }> {
  const fileName = normalizeFileName(input.fileName)
  const { kind, mimeType } = await validateUpload(fileName, input.declaredMime, input.bytes)
  const sha256 = await sha256Hex(input.bytes)

  const reuse = async (existing: repository.FileRecord) => {
    const retry = existing.kind === "document" && existing.status !== "ready" && await repository.claimForRetry(scope, existing.id)
    const record = retry ? await repository.findFile(scope, existing.id) ?? existing : existing
    return { record, duplicate: true, needsIngest: retry }
  }
  const existing = await repository.findBySha(scope, sha256)
  if (existing) return reuse(existing)

  if ((await repository.listFiles(scope)).length >= KNOWLEDGE_LIMITS.filesPerPresentation) {
    throw new ApiError("PAYLOAD_TOO_LARGE", 413, `Bir sunuma en fazla ${KNOWLEDGE_LIMITS.filesPerPresentation} dosya eklenebilir.`)
  }
  const id = crypto.randomUUID()
  const storageKey = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "")
  const inserted = await repository.insertFile({
    id,
    userId: scope.userId,
    documentId: scope.documentId,
    kind,
    fileName,
    mimeType,
    storageKey,
    fileSize: input.bytes.byteLength,
    sha256,
    status: "uploading",
  })
  if (!inserted) {
    const raced = await repository.findBySha(scope, sha256)
    if (!raced) throw new ApiError("CONFLICT", 409, "Dosya aynı anda yükleniyor; yeniden deneyin.")
    return reuse(raced)
  }
  try {
    await blobStore.put(storageKey, id, input.bytes)
  } catch (error) {
    await repository.deleteFile(scope, id)
    throw error
  }
  const status = kind === "image" ? "ready" : "processing"
  await repository.setFileStatus(scope, id, status)
  logKnowledge("uploaded", { fileId: id, kind, bytes: input.bytes.byteLength })
  return { record: { ...inserted, status }, duplicate: false, needsIngest: kind === "document" }
}
