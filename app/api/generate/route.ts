import { NextResponse } from "next/server"
import { loadThemeLibrary } from "@/server/theme/library"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { generateSlides } from "@/lib/groq"
import { buildSlidesArtifactEnvelope, type SlidesState } from "@/lib/artifacts/slidesArtifact"
import { ApiError, apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseJsonRequest } from "@/server/validation/request"
import { generatePresentationRequestSchema, slideDeckSchema } from "@/server/validation/schemas"
import { canonicalizeDeck } from "@/lib/presentation/canonical"
import type { GenerationStage } from "@/lib/api/generation"
import type { z } from "zod"

export const maxDuration = 120

type GenerationInput = z.infer<typeof generatePresentationRequestSchema>

export async function POST(request: Request) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }

    const input = await parseJsonRequest(request, generatePresentationRequestSchema)
    const userId = session.user.id
    if (!request.headers.get("accept")?.includes("application/x-ndjson")) {
      const deck = await createPresentation(input, userId, requestId, { signal: request.signal })
      return NextResponse.json(deck, { headers: { "x-request-id": requestId } })
    }
    return streamPresentation(input, userId, requestId, request.signal)
  } catch (error) {
    return handleApiError(error, requestId)
  }
}

/**
 * The document is inserted only after the whole deck was generated and validated,
 * so a failure or a cancelled request never leaves an empty presentation behind.
 */
async function createPresentation(
  input: GenerationInput,
  userId: string,
  requestId: string,
  options: { signal: AbortSignal; onStage?: (stage: GenerationStage) => void },
) {
  const { themeName, slideCount, customThemeId, ...choices } = input
  const meta = { ...choices, ...(slideCount ? { slideCount: String(slideCount) } : {}) }
  const customTheme = customThemeId
    ? (await loadThemeLibrary(userId)).themes.find((theme) => theme.id === customThemeId)
    : undefined
  if (customThemeId && !customTheme) throw new ApiError("VALIDATION_ERROR", 400, "Seçilen tema bulunamadı.")
  const generated = await generateSlides(input.topic, meta, {
    requestId,
    // A retry of the same form reuses the plan that was already produced.
    generationKey: `generate:${userId}`,
    onStage: options.onStage,
  })

  options.onStage?.("images")
  const documentId = crypto.randomUUID()
  const deck = canonicalizeDeck(slideDeckSchema.parse({
    id: documentId,
    title: generated.title,
    subtitle: generated.subtitle,
    language: generated.language,
    audience: input.audience,
    tone: input.tone,
    aspectRatio: "16:9",
    themeName: themeName ?? generated.themeName,
    customTheme,
    slides: generated.slides.map((slide) => ({ ...slide, id: crypto.randomUUID() })),
    meta,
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

  if (options.signal.aborted) throw new ApiError("INVALID_REQUEST", 400, "Generation was cancelled.")
  const now = new Date()
  await db.insert(schema.documents).values({
    id: documentId,
    title: deck.title,
    themeName: deck.themeName,
    artifactType: "slides",
    version: 1,
    content: envelope,
    userId,
    createdAt: now,
    updatedAt: now,
  })
  return deck
}

/** One JSON object per line: real stages, then either the new id or a safe error. */
function streamPresentation(input: GenerationInput, userId: string, requestId: string, requestSignal: AbortSignal) {
  const encoder = new TextEncoder()
  const cancelled = new AbortController()
  const signal = AbortSignal.any([requestSignal, cancelled.signal])

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
      }
      try {
        const deck = await createPresentation(input, userId, requestId, {
          signal,
          onStage: (stage) => send({ type: "stage", stage }),
        })
        send({ type: "done", id: deck.id })
      } catch (error) {
        const response = handleApiError(error, requestId)
        const payload = await response.json() as { error?: unknown }
        send({ type: "error", status: response.status, error: payload.error })
      } finally {
        if (!cancelled.signal.aborted) controller.close()
      }
    },
    cancel() {
      cancelled.abort()
    },
  })

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "x-request-id": requestId,
    },
  })
}
