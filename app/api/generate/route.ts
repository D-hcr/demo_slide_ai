import { NextResponse } from "next/server"
import { loadThemeLibrary } from "@/server/theme/library"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { generateSlides } from "@/lib/groq"
import { buildSlidesArtifactEnvelope, type SlidesState } from "@/lib/artifacts/slidesArtifact"
import { ApiError, apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseJsonRequest } from "@/server/validation/request"
import { generatePresentationRequestSchema, slideDeckSchema, type SlideDeck } from "@/server/validation/schemas"
import { canonicalizeDeck } from "@/lib/presentation/canonical"
import { setSlideImage } from "@/lib/presentation/slideEdits"
import { imagePolicy, withoutPendingImages } from "@/lib/presentation/imagePolicy"
import { documentImages } from "@/server/knowledge/documentImages"
import { imageReport, placeDocumentImages } from "@/server/knowledge/placeImages"
import { pickThemeForTopic } from "@/lib/slideThemes"
import { publishDraft } from "@/server/documents/drafts"
import { draftSources } from "@/server/generation/sources"
import { buildSourceDeck, DEFAULT_SOURCE_SLIDES, sourceDeckMessage } from "@/server/knowledge/deck"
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
 * The presentation is saved only after the whole deck was generated and
 * validated, so a failure or a cancelled request never lists an empty one.
 * With a draft id the deck is built from that draft's files.
 */
async function createPresentation(
  input: GenerationInput,
  userId: string,
  requestId: string,
  options: { signal: AbortSignal; onStage?: (stage: GenerationStage) => void },
) {
  const { themeName, slideCount, customThemeId, documentId: draftId, ...choices } = input
  const meta = { ...choices, ...(slideCount ? { slideCount: String(slideCount) } : {}) }
  // The request as written: the instructions already hold the topic when it was cut from them.
  const request = [input.instructions?.includes(input.topic) ? "" : input.topic, input.instructions].filter(Boolean).join("\n")
  const customTheme = customThemeId
    ? (await loadThemeLibrary(userId)).themes.find((theme) => theme.id === customThemeId)
    : undefined
  if (customThemeId && !customTheme) throw new ApiError("VALIDATION_ERROR", 400, "Seçilen tema bulunamadı.")

  const sources = draftId ? await draftSources(userId, draftId) : null
  const policy = imagePolicy(request)
  let generated: { title: string; subtitle?: string; language: string; themeName: string; slides: Array<Omit<SlideDeck["slides"][number], "id">> }
  let summary: string
  if (draftId && sources?.hasDocuments) {
    const built = await buildSourceDeck({
      scope: { userId, documentId: draftId },
      request: policy.rest || request,
      slideCount: slideCount ?? DEFAULT_SOURCE_SLIDES,
      exactCount: Boolean(slideCount),
      meta,
      ai: { requestId },
      onStage: options.onStage,
    })
    if (!built) {
      throw new ApiError("VALIDATION_ERROR", 422, "Yüklediğiniz dokümanlarda bu istek için yeterli bilgi bulamadım.")
    }
    generated = {
      title: built.title,
      language: input.language ?? "tr",
      themeName: pickThemeForTopic(input.topic).name,
      slides: built.slides,
    }
    summary = sourceDeckMessage(built)
  } else {
    generated = await generateSlides(input.topic, meta, {
      requestId,
      // A retry of the same form reuses the plan that was already produced.
      generationKey: `generate:${userId}`,
      onStage: options.onStage,
    })
    summary = `“${generated.title}” sunumunu ${generated.slides.length} slayt olarak hazırladım.`
  }

  options.onStage?.("images")
  const documentId = draftId ?? crypto.randomUUID()
  const parsed = canonicalizeDeck(slideDeckSchema.parse({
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
  let slides = parsed.slides
  if (policy.documentImages && draftId && sources?.hasDocuments) {
    const scope = { userId, documentId: draftId }
    const images = await documentImages(scope)
    const placement = placeDocumentImages(slides, images, { rebuild: true })
    slides = placement.slides
    summary = `${summary}\n\n${imageReport(images.length, placement.placed)}`
  } else if (policy.noGeneratedImages) {
    slides = slides.map(withoutPendingImages)
    summary = `${summary}\n\nYeni görsel üretilmedi; slaytlar metin düzeninde.`
  }
  // Pictures taken from the documents in an earlier attempt are not attachments of this request.
  const attached = sources?.images.filter((image) => !policy.documentImages || !image.url
    || !slides.some((slide) => slide.imageUrl === image.url)) ?? []
  const deck = sources ? withPictures({ ...parsed, slides }, attached) : { ...parsed, slides }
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
  const presentation = { title: deck.title, themeName: deck.themeName, content: envelope }
  if (draftId) {
    if (!await publishDraft(userId, draftId, presentation)) {
      throw new ApiError("CONFLICT", 409, "Bu istek zaten tamamlandı.")
    }
  } else {
    const now = new Date()
    await db.insert(schema.documents).values({
      ...presentation,
      id: documentId,
      artifactType: "slides",
      version: 1,
      userId,
      createdAt: now,
      updatedAt: now,
    })
  }
  await saveConversation(documentId, request, summary)
  return deck
}

/** The pictures the user attached go onto the content slides, in order. */
function withPictures(deck: SlideDeck, images: Array<{ url?: string; fileName: string }>) {
  const slides = [...deck.slides]
  const first = slides.length > 1 ? 1 : 0
  images.slice(0, slides.length - first).forEach((image, index) => {
    const position = first + index
    const placed = image.url ? setSlideImage(slides[position], image.url, image.fileName, crypto.randomUUID()) : null
    if (placed) slides[position] = placed
  })
  return { ...deck, slides }
}

/** So the request and its answer are still there after a reload. */
async function saveConversation(documentId: string, request: string, answer: string) {
  const now = Date.now()
  try {
    await db.insert(schema.chatMessages).values([
      { id: crypto.randomUUID(), documentId, role: "user", content: request, createdAt: new Date(now) },
      { id: crypto.randomUUID(), documentId, role: "assistant", content: answer, createdAt: new Date(now + 1) },
    ])
  } catch {
    // The presentation is saved; a missing history entry must not report it as failed.
  }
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
