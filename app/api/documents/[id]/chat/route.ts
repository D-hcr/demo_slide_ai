import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { and, asc, desc, eq } from "drizzle-orm"
import { runWorkspaceCommand } from "@/server/knowledge/chat"
import {
  buildSlidesArtifactEnvelope,
  extractSlidesStateFromDoc,
  pushSnapshot,
  redoState,
  undoState,
} from "@/lib/artifacts/slidesArtifact"
import { ApiError, apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseDocumentId, parseJsonRequest } from "@/server/validation/request"
import { LIMITS } from "@/server/validation/limits"
import { chatRequestSchema } from "@/server/validation/schemas"

type Context = { params: Promise<{ id: string }> }
type OwnedDocument = NonNullable<Awaited<ReturnType<typeof ownedDocument>>>

const activeChatJobs = new Map<string, Promise<Response>>()

async function ownedDocument(documentId: string, userId: string) {
  // POST and GET pass session.user.id here; ownership is the eq(schema.documents.userId, session.user.id) predicate.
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

async function runChatJob(args: {
  requestId: string
  documentId: string
  userId: string
  inputText: string
  commandId?: string
  activeSlideId?: string
  sourceMode?: "sources" | "general"
  imageId?: string
  document: OwnedDocument
}) {
  const { requestId, documentId, userId, inputText, commandId, activeSlideId, sourceMode, imageId, document } = args
  const extracted = extractSlidesStateFromDoc(document)
  const recentDescending = await db
    .select({ role: schema.chatMessages.role, content: schema.chatMessages.content })
    .from(schema.chatMessages)
    .where(eq(schema.chatMessages.documentId, documentId))
    .orderBy(desc(schema.chatMessages.createdAt))
    .limit(LIMITS.chatHistoryCount)
  const result = await runWorkspaceCommand({
    scope: { userId, documentId },
    sourceMode,
    imageId,
    userText: inputText,
    deck: extracted.state.deck,
    messages: recentDescending.reverse(),
    activeSlideId,
    history: { past: extracted.state.past, future: extracted.state.future, trash: extracted.state.trash },
    ai: { requestId, generationKey: `${userId}:${documentId}` },
  })

  let nextState = extracted.state
  const expectedVersion = document.version ?? 1
  let nextVersion = expectedVersion
  if (result.updatedDeck) {
    nextState = result.historyAction === "undo"
      ? undoState(extracted.state)
      : result.historyAction === "redo"
        ? redoState(extracted.state)
        : pushSnapshot({ ...extracted.state, deck: result.updatedDeck }, extracted.state.deck)
    nextVersion += 1
  }
  const envelope = commandId
    ? buildSlidesArtifactEnvelope({
      docId: document.id,
      title: nextState.deck.title,
      themeName: nextState.deck.themeName,
      state: nextState,
      prevArtifact: extracted.artifact,
      bumpVersion: Boolean(result.updatedDeck),
      lastAction: "update",
      commandId,
    })
    : result.updatedDeck
      ? buildSlidesArtifactEnvelope({
        docId: document.id,
        title: nextState.deck.title,
        themeName: nextState.deck.themeName,
        state: nextState,
        prevArtifact: extracted.artifact,
        bumpVersion: true,
        lastAction: "update",
      })
      : null

  const messages = await db.transaction(async (tx) => {
    const lockedDocuments = await tx
      .select({ id: schema.documents.id, version: schema.documents.version })
      .from(schema.documents)
      .where(and(eq(schema.documents.id, document.id), eq(schema.documents.userId, userId)))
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
      content: inputText,
      createdAt: new Date(),
    })

    if (envelope) {
      const updatedDocuments = await tx
        .update(schema.documents)
        .set({
          title: nextState.deck.title,
          themeName: nextState.deck.themeName,
          content: envelope,
          artifactType: "slides",
          version: nextVersion,
          updatedAt: new Date(),
        })
        .where(and(
          eq(schema.documents.id, document.id),
          eq(schema.documents.userId, userId),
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
    ...(result.focusSlideId ? { focusSlideId: result.focusSlideId } : {}),
    deck: {
      ...responseDeck,
      updatedAt: new Date(),
      version: nextVersion,
      pastLen: nextState.past.length,
      futureLen: nextState.future.length,
    },
  }, { headers: { "x-request-id": requestId } })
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
    if (input.commandId) {
      const extracted = extractSlidesStateFromDoc(document)
      if (extracted.artifact?.meta?.lastCommandId === input.commandId || extracted.artifact?.meta?.recentCommandIds?.includes(input.commandId)) {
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
        return NextResponse.json({
          messages,
          deck: {
            ...extracted.state.deck,
            updatedAt: document.updatedAt,
            version: document.version,
            pastLen: extracted.state.past.length,
            futureLen: extracted.state.future.length,
          },
        }, { headers: { "x-request-id": requestId, "x-idempotent-replay": "true" } })
      }
    }
    const jobKey = `${session.user.id}:${documentId}`
    if (activeChatJobs.has(jobKey)) {
      return apiErrorResponse(
        "AI_JOB_IN_PROGRESS",
        "Sunum hazırlanıyor. Lütfen mevcut işlemin tamamlanmasını bekleyin.",
        409,
        requestId
      )
    }
    const job = runChatJob({
      requestId,
      documentId,
      userId: session.user.id,
      inputText: input.text,
      commandId: input.commandId,
      activeSlideId: input.activeSlideId,
      sourceMode: input.sourceMode,
      imageId: input.imageId,
      document,
    })
    activeChatJobs.set(jobKey, job)
    try {
      return await job
    } finally {
      if (activeChatJobs.get(jobKey) === job) activeChatJobs.delete(jobKey)
    }
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
