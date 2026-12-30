/** Every query names the owner; presentation-scoped ones name the presentation too. */
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm"
import { db, schema } from "@/db"
import { extractSlidesStateFromDoc } from "@/lib/artifacts/slidesArtifact"
import { THEME_LIBRARY_TYPE } from "@/server/theme/library"
import { assetUrl, type KnowledgeFile, type KnowledgeKind, type KnowledgeStatus } from "@/lib/knowledge/shared"
import { KNOWLEDGE_LIMITS } from "./limits"
import type { Chunk } from "./chunk"
import { foldText, toTsQuery } from "./search"

export type Scope = { userId: string; documentId: string }

const files = schema.knowledgeDocuments
const chunks = schema.knowledgeChunks

/** True when the knowledge migration has not been applied to this database. */
export function isMissingTable(error: unknown): boolean {
  for (let current = error, depth = 0; current && depth < 4; depth += 1) {
    const value = current as { code?: unknown; cause?: unknown; message?: unknown }
    if (value.code === "42P01") return true
    current = value.cause
  }
  return false
}

export async function ownsPresentation({ userId, documentId }: Scope) {
  const [row] = await db
    .select({ id: schema.documents.id, artifactType: schema.documents.artifactType })
    .from(schema.documents)
    .where(and(eq(schema.documents.id, documentId), eq(schema.documents.userId, userId)))
    .limit(1)
  return Boolean(row) && row.artifactType !== THEME_LIBRARY_TYPE
}

/** Whether the presentation has been generated; a draft has no slides yet. */
export async function hasSlides({ userId, documentId }: Scope) {
  const [row] = await db
    .select({ id: schema.documents.id, title: schema.documents.title, content: schema.documents.content, themeName: schema.documents.themeName })
    .from(schema.documents)
    .where(and(eq(schema.documents.id, documentId), eq(schema.documents.userId, userId)))
    .limit(1)
  return Boolean(row) && extractSlidesStateFromDoc(row).state.deck.slides.length > 0
}

export type FileRecord = typeof files.$inferSelect

const inScope = ({ userId, documentId }: Scope) => and(eq(files.userId, userId), eq(files.documentId, documentId))

export function toKnowledgeFile(row: FileRecord, now = Date.now()): KnowledgeFile {
  const interrupted = (row.status === "processing" || row.status === "uploading")
    && now - row.updatedAt.getTime() > KNOWLEDGE_LIMITS.staleProcessingMs
  const status = interrupted ? "failed" : row.status as KnowledgeStatus
  const errorMessage = interrupted ? "İşleme yarıda kaldı; dosyayı yeniden yükleyin." : row.errorMessage
  return {
    id: row.id,
    kind: row.kind as KnowledgeKind,
    fileName: row.fileName,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
    status,
    ...(status === "failed" && errorMessage ? { errorMessage } : {}),
    ...(row.kind === "image" ? { url: assetUrl(row.id) } : {}),
    createdAt: row.createdAt.toISOString(),
  }
}

export async function listFiles(scope: Scope) {
  return db.select().from(files).where(inScope(scope)).orderBy(desc(files.createdAt))
}

export async function findFile(scope: Scope, id: string) {
  const [row] = await db.select().from(files).where(and(inScope(scope), eq(files.id, id))).limit(1)
  return row ?? null
}

export async function findBySha(scope: Scope, sha256: string) {
  const [row] = await db.select().from(files).where(and(inScope(scope), eq(files.sha256, sha256))).limit(1)
  return row ?? null
}

/** For the picture route and exports: any presentation of this user. */
export async function findOwnedImage(userId: string, id: string) {
  const [row] = await db
    .select()
    .from(files)
    .where(and(eq(files.id, id), eq(files.userId, userId), eq(files.kind, "image")))
    .limit(1)
  return row ?? null
}

/** Returns null when the same content is already stored for this presentation. */
export async function insertFile(value: typeof files.$inferInsert) {
  const [row] = await db.insert(files).values(value).onConflictDoNothing({ target: [files.documentId, files.sha256] }).returning()
  return row ?? null
}

export async function setFileStatus(scope: Scope, id: string, status: KnowledgeStatus, errorMessage: string | null = null) {
  await db.update(files).set({ status, errorMessage, updatedAt: new Date() }).where(and(inScope(scope), eq(files.id, id)))
}

/** Takes a failed or interrupted file back into processing; false when someone else already did. */
export async function claimForRetry(scope: Scope, id: string) {
  const stale = new Date(Date.now() - KNOWLEDGE_LIMITS.staleProcessingMs)
  const rows = await db
    .update(files)
    .set({ status: "processing", errorMessage: null, updatedAt: new Date() })
    .where(and(
      inScope(scope),
      eq(files.id, id),
      sql`(${files.status} = 'failed' or (${files.status} in ('processing', 'uploading') and ${lt(files.updatedAt, stale)}))`,
    ))
    .returning()
  return rows.length === 1
}

/** Chunks and stored bytes go with the row by cascade. */
export async function deleteFile(scope: Scope, id: string) {
  const rows = await db.delete(files).where(and(inScope(scope), eq(files.id, id))).returning()
  return rows.length === 1
}

export async function replaceChunks(fileId: string, items: Array<Chunk & { embedding?: number[]; embeddingModel?: string }>, fileName: string) {
  await db.transaction(async (tx) => {
    await tx.delete(chunks).where(eq(chunks.knowledgeDocumentId, fileId))
    for (let start = 0; start < items.length; start += 100) {
      await tx.insert(chunks).values(items.slice(start, start + 100).map((chunk, offset) => ({
        id: crypto.randomUUID(),
        knowledgeDocumentId: fileId,
        chunkIndex: start + offset,
        content: chunk.content,
        pageNumber: chunk.pageNumber ?? null,
        slideNumber: chunk.slideNumber ?? null,
        heading: chunk.heading ?? null,
        tokenCount: chunk.tokenCount,
        embedding: chunk.embedding ?? null,
        embeddingModel: chunk.embeddingModel ?? null,
        searchText: foldText(`${chunk.heading ?? ""} ${chunk.content}`),
        metadata: {
          fileName,
          ...(chunk.pageNumber ? { page: chunk.pageNumber } : {}),
          ...(chunk.slideNumber ? { slide: chunk.slideNumber } : {}),
          ...(chunk.heading ? { heading: chunk.heading } : {}),
        },
      })))
    }
  })
}

// Built per query, so importing this module does not require the tables to exist.
const chunkColumns = () => ({
  id: chunks.id,
  fileId: files.id,
  fileName: files.fileName,
  chunkIndex: chunks.chunkIndex,
  content: chunks.content,
  pageNumber: chunks.pageNumber,
  slideNumber: chunks.slideNumber,
  heading: chunks.heading,
  tokenCount: chunks.tokenCount,
  searchText: chunks.searchText,
  embedding: chunks.embedding,
  embeddingModel: chunks.embeddingModel,
})

export type StoredChunk = {
  id: string
  fileId: string
  fileName: string
  chunkIndex: number
  content: string
  pageNumber: number | null
  slideNumber: number | null
  heading: string | null
  tokenCount: number
  searchText: string
  embedding: number[] | null
  embeddingModel: string | null
}

/** Ready documents of this presentation of this user; nothing else can be read. */
const readyInScope = (scope: Scope) => and(inScope(scope), eq(files.status, "ready"), eq(files.kind, "document"))

export async function allChunks(scope: Scope, limit: number = KNOWLEDGE_LIMITS.chunksPerPresentation): Promise<StoredChunk[]> {
  return db
    .select(chunkColumns())
    .from(chunks)
    .innerJoin(files, eq(chunks.knowledgeDocumentId, files.id))
    .where(readyInScope(scope))
    .orderBy(asc(files.createdAt), asc(files.id), asc(chunks.chunkIndex))
    .limit(limit)
}

/** PostgreSQL full-text candidates, used when there are no embeddings. */
export async function searchChunks(scope: Scope, terms: string[], limit = 200): Promise<StoredChunk[]> {
  if (!terms.length) return []
  const query = toTsQuery(terms)
  const vector = sql`to_tsvector('simple', ${chunks.searchText})`
  return db
    .select(chunkColumns())
    .from(chunks)
    .innerJoin(files, eq(chunks.knowledgeDocumentId, files.id))
    .where(and(readyInScope(scope), sql`${vector} @@ to_tsquery('simple', ${query})`))
    .orderBy(sql`ts_rank(${vector}, to_tsquery('simple', ${query})) desc`, asc(chunks.chunkIndex))
    .limit(limit)
}

export async function countChunks(scope: Scope) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(chunks)
    .innerJoin(files, eq(chunks.knowledgeDocumentId, files.id))
    .where(readyInScope(scope))
  return row?.count ?? 0
}

export async function filesByIds(userId: string, ids: string[]) {
  if (!ids.length) return []
  return db.select().from(files).where(and(eq(files.userId, userId), inArray(files.id, ids)))
}
