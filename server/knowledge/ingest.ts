/** storage → text → chunks → embeddings → ready. Failures keep a safe message. */
import { extractUnits } from "./extract"
import { chunkUnits } from "./chunk"
import { createEmbeddingProvider, ProviderConfigError, type EmbeddingProvider } from "./embeddings"
import { IngestError } from "./errors"
import { KNOWLEDGE_LIMITS } from "./limits"
import { formatFor } from "./files"
import * as repository from "./repository"
import { blobStore } from "./storage"
import { logKnowledge } from "./log"

export async function ingestFile(
  scope: repository.Scope,
  fileId: string,
  options: { embeddings?: () => EmbeddingProvider | null } = {},
) {
  const startedAt = Date.now()
  try {
    const file = await repository.findFile(scope, fileId)
    if (!file || file.kind !== "document") return
    const bytes = await blobStore.get(file.storageKey)
    if (!bytes) throw new IngestError("Yüklenen dosya bulunamadı; yeniden yükleyin.")
    const chunks = chunkUnits(await extractUnits(formatFor(file.fileName), bytes))
    if (!chunks.length) throw new IngestError("Dosyada anlamlı metin bulunamadı.")
    // Refused rather than cut short, so an answer never rests on half a file unnoticed.
    if (chunks.length > KNOWLEDGE_LIMITS.chunksPerFile) throw new IngestError("Dosya çok fazla bölümden oluşuyor; daha küçük dosyalara ayırın.")
    if (await repository.countChunks(scope) + chunks.length > KNOWLEDGE_LIMITS.chunksPerPresentation) {
      throw new IngestError("Bu sunumun doküman sınırı doldu. Kullanmadığınız bir dosyayı kaldırıp yeniden deneyin.")
    }

    const provider = (options.embeddings ?? createEmbeddingProvider)()
    let vectors: number[][] | undefined
    if (provider) {
      try {
        vectors = await provider.embed(chunks.map((chunk) => chunk.content))
      } catch {
        throw new IngestError("Embedding sağlayıcısından yanıt alınamadı; daha sonra yeniden deneyin.")
      }
    }
    await repository.replaceChunks(
      file.id,
      chunks.map((chunk, index) => vectors ? { ...chunk, embedding: vectors[index], embeddingModel: provider!.model } : chunk),
      file.fileName,
    )
    await repository.setFileStatus(scope, fileId, "ready")
    logKnowledge("ingested", { fileId, chunks: chunks.length, embedded: Boolean(vectors), elapsedMs: Date.now() - startedAt })
  } catch (error) {
    const message = error instanceof IngestError || error instanceof ProviderConfigError
      ? error.message
      : "Dosya işlenemedi."
    logKnowledge("ingest_failed", { fileId, reason: error instanceof Error ? error.name : "unknown", elapsedMs: Date.now() - startedAt })
    await repository.setFileStatus(scope, fileId, "failed", message.slice(0, 300))
  }
}
