import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { and, eq } from "drizzle-orm"
import {
  buildSlidesArtifactEnvelope,
  extractSlidesStateFromDoc,
  type SlidesState,
} from "@/lib/artifacts/slidesArtifact"
import { apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { planImageCopies } from "@/server/knowledge/assets"
import { parseDocumentId, parseEmptyJsonRequest } from "@/server/validation/request"
import { emptyRequestSchema, slideDeckSchema } from "@/server/validation/schemas"

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const sourceId = parseDocumentId((await context.params).id)
    await parseEmptyJsonRequest(request, emptyRequestSchema)
    const rows = await db
      .select({
        id: schema.documents.id,
        title: schema.documents.title,
        themeName: schema.documents.themeName,
        content: schema.documents.content,
      })
      .from(schema.documents)
      .where(and(eq(schema.documents.id, sourceId), eq(schema.documents.userId, session.user.id)))
      .limit(1)
    const source = rows[0]
    if (!source) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)

    const extracted = extractSlidesStateFromDoc(source)
    const documentId = crypto.randomUUID()
    const copySuffix = " (Kopya)"
    const duplicateTitle = source.title.length + copySuffix.length <= 200
      ? `${source.title}${copySuffix}`
      : source.title
    const parsedDeck = slideDeckSchema.parse({
      ...extracted.state.deck,
      id: documentId,
      title: duplicateTitle,
      slides: extracted.state.deck.slides.map((slide) => ({ ...slide, id: crypto.randomUUID() })),
    })
    const images = planImageCopies(session.user.id, parsedDeck, documentId)
    const deck = images.deck
    const state: SlidesState = { deck, past: [], future: [] }
    const envelope = buildSlidesArtifactEnvelope({
      docId: documentId,
      title: deck.title,
      themeName: deck.themeName,
      state,
      prevArtifact: null,
      bumpVersion: false,
      lastAction: "create",
    })
    const now = new Date()
    await db.insert(schema.documents).values({
      id: documentId,
      title: deck.title,
      themeName: deck.themeName,
      artifactType: "slides",
      version: 1,
      content: envelope,
      userId: session.user.id,
      createdAt: now,
      updatedAt: now,
    })
    await images.copy()
    return NextResponse.json({
      id: documentId,
      title: deck.title,
      themeName: deck.themeName,
      updatedAt: now,
      version: 1,
    }, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
