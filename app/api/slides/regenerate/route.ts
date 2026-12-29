import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { and, eq } from "drizzle-orm"
import { regenerateSlideText, regenerateSlideImagePrompt } from "@/lib/groq"
import {
  buildSlidesArtifactEnvelope,
  extractSlidesStateFromDoc,
  pushSnapshot,
} from "@/lib/artifacts/slidesArtifact"
import { ApiError, apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseJsonRequest } from "@/server/validation/request"
import { regenerateSlideRequestSchema, slideSchema } from "@/server/validation/schemas"
import { synchronizeSlideElements } from "@/lib/presentation/canonical"

export async function POST(request: Request) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const input = await parseJsonRequest(request, regenerateSlideRequestSchema)
    const rows = await db
      .select({
        id: schema.documents.id,
        title: schema.documents.title,
        themeName: schema.documents.themeName,
        content: schema.documents.content,
        version: schema.documents.version,
      })
      .from(schema.documents)
      .where(and(eq(schema.documents.id, input.documentId), eq(schema.documents.userId, session.user.id)))
      .limit(1)
    const document = rows[0]
    if (!document) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)

    const extracted = extractSlidesStateFromDoc(document)
    const index = extracted.state.deck.slides.findIndex((slide) => slide.id === input.slideId)
    if (index === -1) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)
    const target = extracted.state.deck.slides[index]
    const patch = input.mode === "text"
      ? await regenerateSlideText(target, extracted.state.deck.meta)
      : await regenerateSlideImagePrompt(target, extracted.state.deck.meta)
    const updatedSlide = synchronizeSlideElements(target, slideSchema.parse({
      ...target,
      ...patch,
      // New text was not taken from the uploaded files.
      ...(input.mode === "text" ? { sources: undefined } : {}),
    }))
    const slides = extracted.state.deck.slides.map((slide, slideIndex) =>
      slideIndex === index ? updatedSlide : slide
    )
    const nextDeck = { ...extracted.state.deck, slides }
    const nextState = pushSnapshot({ ...extracted.state, deck: nextDeck }, extracted.state.deck)
    const envelope = buildSlidesArtifactEnvelope({
      docId: document.id,
      title: nextDeck.title,
      themeName: nextDeck.themeName,
      state: nextState,
      prevArtifact: extracted.artifact,
      bumpVersion: true,
      lastAction: "regenerate",
    })
    const nextVersion = (document.version ?? 1) + 1

    const updated = await db.update(schema.documents).set({
      content: envelope,
      version: nextVersion,
      updatedAt: new Date(),
    }).where(and(
      eq(schema.documents.id, document.id),
      eq(schema.documents.userId, session.user.id),
      eq(schema.documents.version, document.version)
    )).returning()
    if (updated.length !== 1) {
      throw new ApiError("CONFLICT", 409, "Document changed while this slide was being regenerated. Reload before retrying.")
    }

    return NextResponse.json({
      slide: updatedSlide,
      version: nextVersion,
      pastLen: nextState.past.length,
      futureLen: nextState.future.length,
    }, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
