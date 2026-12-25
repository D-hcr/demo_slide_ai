import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { and, eq } from "drizzle-orm"
import { ZodError } from "zod"
import {
  buildSlidesArtifactEnvelope,
  extractSlidesStateFromDoc,
  isArtifactEnvelope,
  isImageHydrationOnly,
  pushSnapshot,
  redoState,
  undoState,
} from "@/lib/artifacts/slidesArtifact"
import { ApiError, apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseDocumentId, parseJsonRequest } from "@/server/validation/request"
import {
  documentHistoryActionRequestSchema,
  documentUpdateRequestSchema,
  slideDeckSchema,
} from "@/server/validation/schemas"
import { assignServerIdsForUpdate } from "@/lib/presentation/canonical"

type Context = { params: Promise<{ id: string }> }

async function ownedDocument(documentId: string, userId: string) {
  const rows = await db
    .select({
      id: schema.documents.id,
      title: schema.documents.title,
      content: schema.documents.content,
      themeName: schema.documents.themeName,
      updatedAt: schema.documents.updatedAt,
      version: schema.documents.version,
    })
    .from(schema.documents)
    .where(and(eq(schema.documents.id, documentId), eq(schema.documents.userId, userId)))
    .limit(1)
  return rows[0] ?? null
}

export async function GET(_request: Request, context: Context) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const documentId = parseDocumentId((await context.params).id)
    const document = await ownedDocument(documentId, session.user.id)
    if (!document) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)
    const extracted = extractSlidesStateFromDoc(document)

    // Existing Phase 1 compatibility behavior is intentionally preserved.
    // Removing GET-time legacy writes belongs to Phase 3 (BUG-007).
    if (!isArtifactEnvelope(document.content) || extracted.normChanged) {
      const envelope = buildSlidesArtifactEnvelope({
        docId: document.id,
        title: extracted.state.deck.title,
        themeName: extracted.state.deck.themeName,
        state: extracted.state,
        prevArtifact: extracted.artifact,
        bumpVersion: false,
        lastAction: isArtifactEnvelope(document.content) ? "manual-edit" : "create",
      })
      await db.update(schema.documents).set({
        content: envelope,
        artifactType: "slides",
        updatedAt: new Date(),
      }).where(and(eq(schema.documents.id, document.id), eq(schema.documents.userId, session.user.id)))
    }

    return NextResponse.json({
      id: document.id,
      title: extracted.state.deck.title,
      subtitle: extracted.state.deck.subtitle,
      language: extracted.state.deck.language,
      audience: extracted.state.deck.audience,
      tone: extracted.state.deck.tone,
      aspectRatio: extracted.state.deck.aspectRatio,
      slides: extracted.state.deck.slides,
      themeName: extracted.state.deck.themeName,
      customTheme: extracted.state.deck.customTheme,
      meta: extracted.state.deck.meta ?? null,
      updatedAt: document.updatedAt,
      version: document.version,
      pastLen: extracted.state.past.length,
      futureLen: extracted.state.future.length,
    }, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}

export async function PATCH(request: Request, context: Context) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const documentId = parseDocumentId((await context.params).id)
    const input = await parseJsonRequest(request, documentUpdateRequestSchema)
    const document = await ownedDocument(documentId, session.user.id)
    if (!document) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)
    if (document.version !== input.version) {
      return apiErrorResponse(
        "CONFLICT",
        "Document changed since it was loaded. Reload before saving again.",
        409,
        requestId
      )
    }
    const extracted = extractSlidesStateFromDoc(document)
    const candidate = slideDeckSchema.parse({
      ...extracted.state.deck,
      title: input.title ?? extracted.state.deck.title,
      subtitle: input.subtitle ?? extracted.state.deck.subtitle,
      language: input.language ?? extracted.state.deck.language ?? "tr",
      audience: input.audience ?? extracted.state.deck.audience,
      tone: input.tone ?? extracted.state.deck.tone,
      aspectRatio: input.aspectRatio ?? "16:9",
      themeName: input.themeName ?? extracted.state.deck.themeName,
      customTheme: input.customTheme === undefined ? extracted.state.deck.customTheme : input.customTheme ?? undefined,
      slides: input.slides,
      meta: input.meta ?? extracted.state.deck.meta,
    })
    const nextDeck = assignServerIdsForUpdate(extracted.state.deck, candidate, () => crypto.randomUUID())
    const nextState = isImageHydrationOnly(extracted.state.deck, nextDeck)
      ? { ...extracted.state, deck: nextDeck }
      : pushSnapshot({ ...extracted.state, deck: nextDeck }, extracted.state.deck)
    const envelope = buildSlidesArtifactEnvelope({
      docId: document.id,
      title: nextDeck.title,
      themeName: nextDeck.themeName,
      state: nextState,
      prevArtifact: extracted.artifact,
      bumpVersion: true,
      lastAction: "update",
    })
    const nextVersion = (document.version ?? 1) + 1
    const updated = await db.update(schema.documents).set({
        title: nextDeck.title,
        themeName: nextDeck.themeName,
        content: envelope,
        artifactType: "slides",
        version: nextVersion,
        updatedAt: new Date(),
      }).where(and(
        eq(schema.documents.id, document.id),
        eq(schema.documents.userId, session.user.id),
        eq(schema.documents.version, input.version)
      )).returning()
    if (updated.length !== 1) {
      throw new ApiError(
        "CONFLICT",
        409,
        "Document changed while the update was being saved. Reload before retrying."
      )
    }

    return NextResponse.json({
      ...nextDeck,
      version: nextVersion,
      pastLen: nextState.past.length,
      futureLen: nextState.future.length,
    }, { headers: { "x-request-id": requestId } })
  } catch (error) {
    if (process.env.NODE_ENV !== "production" && error instanceof ZodError) {
      console.warn(JSON.stringify({
        component: "document-update",
        event: "validation_failed",
        requestId,
        issues: error.issues.map((issue) => ({ path: issue.path.join("."), code: issue.code })),
      }))
    }
    return handleApiError(error, requestId)
  }
}

export async function POST(request: Request, context: Context) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const documentId = parseDocumentId((await context.params).id)
    const input = await parseJsonRequest(request, documentHistoryActionRequestSchema)
    const document = await ownedDocument(documentId, session.user.id)
    if (!document) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)
    const extracted = extractSlidesStateFromDoc(document)
    if (input.action === "undo" && !extracted.state.past.length) {
      return apiErrorResponse("INVALID_REQUEST", "Nothing to undo.", 400, requestId)
    }
    if (input.action === "redo" && !extracted.state.future.length) {
      return apiErrorResponse("INVALID_REQUEST", "Nothing to redo.", 400, requestId)
    }
    const nextState = input.action === "undo" ? undoState(extracted.state) : redoState(extracted.state)
    const envelope = buildSlidesArtifactEnvelope({
      docId: document.id,
      title: nextState.deck.title,
      themeName: nextState.deck.themeName,
      state: nextState,
      prevArtifact: extracted.artifact,
      bumpVersion: true,
      lastAction: input.action,
    })
    const nextVersion = (document.version ?? 1) + 1
    const updated = await db.update(schema.documents).set({
      title: nextState.deck.title,
      themeName: nextState.deck.themeName,
      content: envelope,
      artifactType: "slides",
      version: nextVersion,
      updatedAt: new Date(),
    }).where(and(
      eq(schema.documents.id, document.id),
      eq(schema.documents.userId, session.user.id),
      eq(schema.documents.version, document.version)
    )).returning()
    if (updated.length !== 1) {
      throw new ApiError("CONFLICT", 409, "Document changed while history was being applied. Reload before retrying.")
    }
    return NextResponse.json({
      ok: true,
      deck: nextState.deck,
      version: nextVersion,
      pastLen: nextState.past.length,
      futureLen: nextState.future.length,
    }, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}

export async function DELETE(_request: Request, context: Context) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const documentId = parseDocumentId((await context.params).id)
    await db.delete(schema.documents)
      .where(and(eq(schema.documents.id, documentId), eq(schema.documents.userId, session.user.id)))
    return NextResponse.json({ ok: true }, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
