/**
 * Where file bytes live. The database is used because it works both in local
 * Node and on Cloudflare Workers, needs no new infrastructure, is never public
 * and is emptied by the same cascade that removes the file's record. Another
 * provider (R2, S3) only has to implement this interface.
 */
import { eq } from "drizzle-orm"
import { db, schema } from "@/db"

export type BlobStore = {
  put(storageKey: string, knowledgeDocumentId: string, bytes: Uint8Array): Promise<void>
  get(storageKey: string): Promise<Uint8Array | null>
}

export const databaseBlobStore: BlobStore = {
  async put(storageKey, knowledgeDocumentId, data) {
    await db.insert(schema.knowledgeBlobs).values({ storageKey, knowledgeDocumentId, data })
  },
  async get(storageKey) {
    const [row] = await db
      .select({ data: schema.knowledgeBlobs.data })
      .from(schema.knowledgeBlobs)
      .where(eq(schema.knowledgeBlobs.storageKey, storageKey))
      .limit(1)
    return row ? new Uint8Array(row.data) : null
  },
}

export const blobStore: BlobStore = databaseBlobStore
