/**
 * A draft holds the files of a presentation that is being built. It is a normal
 * owner-scoped document row marked by its type (no migration), never listed, and
 * turned into a presentation only when generation succeeds.
 */
import { and, eq, lt } from "drizzle-orm"
import { db, schema } from "@/db"

export const DRAFT_TYPE = "draft"
const STALE_DRAFT_MS = 24 * 60 * 60 * 1_000

const ownedDraft = (userId: string) => [
  eq(schema.documents.userId, userId),
  eq(schema.documents.artifactType, DRAFT_TYPE),
] as const

export async function createDraft(userId: string, prompt: string) {
  // Abandoned attempts go away, with their files, the next time one is started.
  await db.delete(schema.documents)
    .where(and(...ownedDraft(userId), lt(schema.documents.updatedAt, new Date(Date.now() - STALE_DRAFT_MS))))
  const id = crypto.randomUUID()
  const now = new Date()
  await db.insert(schema.documents).values({
    id,
    userId,
    title: prompt.replace(/\s+/g, " ").slice(0, 120),
    themeName: "Default",
    artifactType: DRAFT_TYPE,
    version: 1,
    content: [],
    createdAt: now,
    updatedAt: now,
  })
  return id
}

export async function isOwnedDraft(userId: string, id: string) {
  const [row] = await db
    .select({ id: schema.documents.id })
    .from(schema.documents)
    .where(and(eq(schema.documents.id, id), ...ownedDraft(userId)))
    .limit(1)
  return Boolean(row)
}

/** Returns false when the draft is gone or was already filled by another request. */
export async function publishDraft(
  userId: string,
  id: string,
  presentation: { title: string; themeName: string; content: unknown },
) {
  const rows = await db.update(schema.documents)
    .set({ ...presentation, artifactType: "slides", updatedAt: new Date() })
    .where(and(eq(schema.documents.id, id), ...ownedDraft(userId)))
    .returning()
  return rows.length === 1
}
