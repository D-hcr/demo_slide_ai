import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { and, eq } from "drizzle-orm"
import { buildSlidesArtifactEnvelope, extractSlidesStateFromDoc, pushSnapshot } from "@/lib/artifacts/slidesArtifact"
import { apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseDocumentId, parseJsonRequest } from "@/server/validation/request"
import { documentMetadataRequestSchema, slideDeckSchema } from "@/server/validation/schemas"

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const documentId = parseDocumentId((await context.params).id)
    const input = await parseJsonRequest(request, documentMetadataRequestSchema)
    const owned = and(eq(schema.documents.id, documentId), eq(schema.documents.userId, session.user.id))
    const found = await db
      .select({
        id: schema.documents.id,
        title: schema.documents.title,
        themeName: schema.documents.themeName,
        content: schema.documents.content,
        version: schema.documents.version,
      })
      .from(schema.documents)
      .where(owned)
      .limit(1)
    const document = found[0]
    if (!document) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)

    // The deck inside `content` is what the editor shows, so it has to change with the columns.
    const extracted = extractSlidesStateFromDoc(document)
    const nextDeck = slideDeckSchema.parse({
      ...extracted.state.deck,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.themeName !== undefined ? { themeName: input.themeName, customTheme: undefined } : {}),
    })
    const envelope = buildSlidesArtifactEnvelope({
      docId: document.id,
      title: nextDeck.title,
      themeName: nextDeck.themeName,
      state: pushSnapshot({ ...extracted.state, deck: nextDeck }, extracted.state.deck),
      prevArtifact: extracted.artifact,
      bumpVersion: true,
      lastAction: "update",
    })
    const updated = await db.update(schema.documents).set({
      title: nextDeck.title,
      themeName: nextDeck.themeName,
      content: envelope,
      version: document.version + 1,
      updatedAt: new Date(),
    }).where(and(owned, eq(schema.documents.version, document.version))).returning()
    if (updated.length !== 1) {
      return apiErrorResponse("CONFLICT", "Sunum başka bir yerde değişti. Tekrar deneyin.", 409, requestId)
    }

    const updatedRows = await db
      .select({
        id: schema.documents.id,
        title: schema.documents.title,
        themeName: schema.documents.themeName,
        updatedAt: schema.documents.updatedAt,
      })
      .from(schema.documents)
      .where(and(eq(schema.documents.id, documentId), eq(schema.documents.userId, session.user.id)))
      .limit(1)
    if (!updatedRows[0]) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)
    return NextResponse.json(updatedRows[0], { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
