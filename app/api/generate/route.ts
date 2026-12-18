import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { generateSlides } from "@/lib/groq"
import { buildSlidesArtifactEnvelope, type SlidesState } from "@/lib/artifacts/slidesArtifact"
import { apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseJsonRequest } from "@/server/validation/request"
import { generatePresentationRequestSchema, slideDeckSchema } from "@/server/validation/schemas"
import { canonicalizeDeck } from "@/lib/presentation/canonical"

export async function POST(request: Request) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }

    const input = await parseJsonRequest(request, generatePresentationRequestSchema)
    const generated = await generateSlides(input.topic, input, { requestId })
    const documentId = crypto.randomUUID()
    const deck = canonicalizeDeck(slideDeckSchema.parse({
      id: documentId,
      title: generated.title,
      subtitle: generated.subtitle,
      language: generated.language,
      audience: input.audience,
      tone: input.tone,
      aspectRatio: "16:9",
      themeName: generated.themeName,
      slides: generated.slides.map((slide) => ({ ...slide, id: crypto.randomUUID() })),
      meta: input,
    }), () => crypto.randomUUID())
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

    return NextResponse.json(deck, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
