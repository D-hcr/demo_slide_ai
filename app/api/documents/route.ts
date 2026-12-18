import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { desc, eq, and } from "drizzle-orm"
import { ZodError } from "zod"
import { buildSlidesArtifactEnvelope, type SlidesState } from "@/lib/artifacts/slidesArtifact"
import { ApiError, apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseJsonRequest } from "@/server/validation/request"
import { createDocumentRequestSchema, slideDeckSchema } from "@/server/validation/schemas"

async function parseCreateDocumentRequest(request: Request) {
  try {
    return await parseJsonRequest(request, createDocumentRequestSchema)
  } catch (error) {
    if (error instanceof ZodError) {
      throw new ApiError("VALIDATION_ERROR", 400, "Invalid request.")
    }
    throw error
  }
}

export async function GET() {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const documents = await db
      .select({
        id: schema.documents.id,
        title: schema.documents.title,
        updatedAt: schema.documents.updatedAt,
      })
      .from(schema.documents)
      .where(eq(schema.documents.userId, session.user.id))
      .orderBy(desc(schema.documents.updatedAt))
    return NextResponse.json(documents, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}

export async function POST(request: Request) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const input = await parseCreateDocumentRequest(request)
    const documentId = crypto.randomUUID()
    const deck = slideDeckSchema.parse({
      id: documentId,
      title: input.title ?? "New Presentation",
      themeName: input.themeName ?? "Default",
      slides: [],
    })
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
    const createdRows = await db
      .select({
        id: schema.documents.id,
        title: schema.documents.title,
        themeName: schema.documents.themeName,
        updatedAt: schema.documents.updatedAt,
        version: schema.documents.version,
      })
      .from(schema.documents)
      .where(and(eq(schema.documents.id, documentId), eq(schema.documents.userId, session.user.id)))
      .limit(1)
    return NextResponse.json(
      createdRows[0] ?? { id: documentId, title: deck.title, themeName: deck.themeName, updatedAt: now, version: 1 },
      { headers: { "x-request-id": requestId } }
    )
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
