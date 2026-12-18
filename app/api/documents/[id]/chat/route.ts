import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { and, asc, desc, eq } from "drizzle-orm"
import { runDeckChatCommand } from "@/lib/deckChat"
import {
  buildSlidesArtifactEnvelope,
  extractSlidesStateFromDoc,
  pushSnapshot,
} from "@/lib/artifacts/slidesArtifact"
import { ApiError, apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseDocumentId, parseJsonRequest } from "@/server/validation/request"
import { LIMITS } from "@/server/validation/limits"
import { chatRequestSchema } from "@/server/validation/schemas"

type Context = { params: Promise<{ id: string }> }

async function ownedDocument(documentId: string, userId: string) {
  const documents = await db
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
  return documents[0] ?? null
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
    const messages = await db
      .select({
        id: schema.chatMessages.id,
        role: schema.chatMessages.role,
        content: schema.chatMessages.content,
        createdAt: schema.chatMessages.createdAt,
      })
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.documentId, documentId))
      .orderBy(asc(schema.chatMessages.createdAt))
    const extracted = extractSlidesStateFromDoc(document)
    return NextResponse.json({
      messages,
      deck: {
        ...extracted.state.deck,
        updatedAt: document.updatedAt,
        version: document.version,
        pastLen: extracted.state.past.length,
        futureLen: extracted.state.future.length,
      },
    }, { headers: { "x-request-id": requestId } })
  } catch (error) {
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
    const input = await parseJsonRequest(request, chatRequestSchema)
    const document = await ownedDocument(documentId, session.user.id)
    if (!document) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)
    const extracted = extractSlidesStateFromDoc(document)
    const recentDescending = await db
      .select({ role: schema.chatMessages.role, content: schema.chatMessages.content })
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.documentId, documentId))
      .orderBy(desc(schema.chatMessages.createdAt))
      .limit(LIMITS.chatHistoryCount)
    const result = await runDeckChatCommand({
      userText: input.text,
      deck: extracted.state.deck,
      messages: recentDescending.reverse(),
      ai: { requestId },
    })

    let nextState = extracted.state
    const expectedVersion = document.version ?? 1
    let nextVersion = expectedVersion
    let envelope: ReturnType<typeof buildSlidesArtifactEnvelope> | null = null
    if (result.updatedDeck) {
      nextState = pushSnapshot(
        { ...extracted.state, deck: result.updatedDeck },
        extracted.state.deck
      )
      envelope = buildSlidesArtifactEnvelope({
        docId: document.id,
        title: result.updatedDeck.title,
        themeName: result.updatedDeck.themeName,
        state: nextState,
        prevArtifact: extracted.artifact,
        bumpVersion: true,
        lastAction: "update",
      })
      nextVersion += 1
    }

    const messages = await db.transaction(async (tx) => {
      const lockedDocuments = await tx
        .select({ id: schema.documents.id, version: schema.documents.version })
        .from(schema.documents)
        .where(and(eq(schema.documents.id, document.id), eq(schema.documents.userId, session.user.id)))
        .for("update")
        .limit(1)
      const lockedDocument = lockedDocuments[0]
      if (!lockedDocument) throw new ApiError("NOT_FOUND", 404, "Resource not found.")
      if (lockedDocument.version !== expectedVersion) {
        throw new ApiError(
          "CONFLICT",
          409,
          "Document changed while the AI response was being generated. Please retry."
        )
      }

      await tx.insert(schema.chatMessages).values({
        id: crypto.randomUUID(),
        documentId,
        role: "user",
        content: input.text,
        createdAt: new Date(),
      })

      if (result.updatedDeck && envelope) {
        const updatedDocuments = await tx
          .update(schema.documents)
          .set({
            title: result.updatedDeck.title,
            themeName: result.updatedDeck.themeName,
            content: envelope,
            artifactType: "slides",
            version: nextVersion,
            updatedAt: new Date(),
          })
          .where(and(
            eq(schema.documents.id, document.id),
            eq(schema.documents.userId, session.user.id),
            eq(schema.documents.version, expectedVersion)
          ))
          .returning()
        if (updatedDocuments.length !== 1) {
          throw new ApiError(
            "CONFLICT",
            409,
            "Document changed while the AI response was being generated. Please retry."
          )
        }
      }

      await tx.insert(schema.chatMessages).values({
        id: crypto.randomUUID(),
        documentId,
        role: "assistant",
        content: result.assistantText,
        createdAt: new Date(),
      })

      return tx
        .select({
          id: schema.chatMessages.id,
          role: schema.chatMessages.role,
          content: schema.chatMessages.content,
          createdAt: schema.chatMessages.createdAt,
        })
        .from(schema.chatMessages)
        .where(eq(schema.chatMessages.documentId, documentId))
        .orderBy(asc(schema.chatMessages.createdAt))
    })
    const responseDeck = result.updatedDeck ?? extracted.state.deck
    return NextResponse.json({
      messages,
      deck: {
        ...responseDeck,
        updatedAt: new Date(),
        version: nextVersion,
        pastLen: nextState.past.length,
        futureLen: nextState.future.length,
      },
    }, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
