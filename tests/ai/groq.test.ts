import { describe, expect, it, vi } from "vitest"
import {
  generateSlides,
  regenerateSlideImagePrompt,
  regenerateSlideText,
} from "../../lib/groq"
import type { AiConfig } from "../../server/ai/config"
import type { AiProvider } from "../../server/ai/executor"
import type { Slide } from "../../types/slide"
import { validBatches, validGeneratedDeck, validPlan } from "../fixtures/presentation"
import OpenAI from "openai"

const config: AiConfig = {
  apiKey: "test-key",
  model: "test-model",
  requestTimeoutMs: 100,
  totalTimeoutMs: 200,
  maxRetries: 0,
  retryDelayMs: 0,
  maxOutputTokens: 100,
  maxResponseBytes: 10_000,
}

function runtime(...responses: Array<string | Error>) {
  let index = 0
  const provider: AiProvider = { complete: vi.fn(async () => {
    const response = responses[Math.min(index++, responses.length - 1)]
    if (response instanceof Error) throw response
    return response
  }) }
  return { provider, options: { provider, config } }
}

const slide: Slide = {
  id: "existing-slide",
  title: "Existing title",
  bullets: ["Existing bullet"],
  imagePrompt: "Existing image",
  layout: "text-left",
  notes: "Existing notes",
}

describe("presentation AI contracts", () => {
  it("validates generated presentations and leaves IDs for the server", async () => {
    const { provider, options } = runtime(...[validPlan, ...validBatches].map((value) => JSON.stringify(value)))

    const deck = await generateSlides("Runtime validation", undefined, options)
    expect(deck.slides).toHaveLength(8)
    expect(deck.slides[0]).not.toHaveProperty("id")
    expect(provider.complete).toHaveBeenCalledTimes(4)
    expect(deck.slides.map(({ type, layout }) => ({ type, layout })))
      .toEqual(validPlan.slides.map(({ type, layout }) => ({ type, layout })))
    expect(provider.complete).toHaveBeenNthCalledWith(1, expect.objectContaining({
      aiStage: "planner", structuredOutput: expect.objectContaining({ name: "presentation_plan" }),
    }))
  })

  it("uses plan fallbacks for model-supplied IDs instead of losing the deck", async () => {
    const { options } = runtime(
      JSON.stringify(validPlan),
      JSON.stringify({
        slides: validBatches[0].slides.map((entry) => ({
          ...entry, slide: { ...entry.slide, id: "model-controlled-id" },
        })),
      })
    )
    await expect(generateSlides("Runtime validation", undefined, options))
      .resolves.toMatchObject({
        slides: expect.arrayContaining([
          expect.objectContaining({ contentSource: "plan-fallback" }),
        ]),
      })
  })

  it("retries provider JSON validation in the planner once before composing", async () => {
    const error = new OpenAI.APIError(400, { code: "json_validate_failed" }, undefined, new Headers())
    const { provider, options } = runtime(error, ...[validPlan, ...validBatches].map((value) => JSON.stringify(value)))
    await expect(generateSlides("Runtime validation", undefined, {
      ...options, config: { ...config, maxRetries: 3 },
    })).resolves.toMatchObject({ slides: expect.any(Array) })
    expect(provider.complete).toHaveBeenNthCalledWith(2, expect.objectContaining({ aiStage: "planner", attempt: 1 }))
    expect(provider.complete).toHaveBeenCalledTimes(5)
  })

  it.each([
    '{"slides":',
    JSON.stringify({ slides: validBatches[0].slides.slice(1) }),
    JSON.stringify({ slides: [...validBatches[0].slides].reverse() }),
    JSON.stringify({ slides: validBatches[0].slides.map((entry) =>
      ({ ...entry, slide: { ...entry.slide, type: "content" } })) }),
    JSON.stringify({ slides: validBatches[0].slides.map((entry) =>
      ({ ...entry, slide: { ...entry.slide, layout: "full-image" } })) }),
  ])("retries only the rejected composer batch", async (badBatch) => {
    const { options, provider } = runtime(
      JSON.stringify(validPlan), badBatch, ...validBatches.map((batch) => JSON.stringify(batch)),
    )
    const deck = await generateSlides("Runtime validation", undefined, {
      ...options, config: { ...config, maxRetries: 1 },
    })
    expect(deck.slides.map((slide) => slide.title)).toEqual(validGeneratedDeck.slides.map((slide) => slide.title))
    expect(provider.complete).toHaveBeenNthCalledWith(3, expect.objectContaining({ aiStage: "composer", attempt: 1 }))
    expect(provider.complete).toHaveBeenCalledTimes(5)
  })

  it("keeps successful batches and uses deterministic plan fallbacks after batch and slide validation failures", async () => {
    const invalid = JSON.stringify({ slides: [] })
    const { options, provider } = runtime(
      JSON.stringify(validPlan),
      JSON.stringify(validBatches[0]),
      JSON.stringify(validBatches[1]),
      invalid, invalid,
      invalid, invalid, invalid,
    )
    const deck = await generateSlides("Runtime validation", undefined, {
      ...options, config: { ...config, maxRetries: 1 },
    })

    expect(deck.slides).toHaveLength(8)
    expect(deck.slides.slice(0, 6).map((slide) => slide.title))
      .toEqual(validGeneratedDeck.slides.slice(0, 6).map((slide) => slide.title))
    expect(deck.slides.slice(6).every((slide) => slide.contentSource === "plan-fallback")).toBe(true)
    expect(deck.slides.slice(6).every((slide) => slide.title && slide.bullets.length && slide.imagePrompt)).toBe(true)
    expect(provider.complete).toHaveBeenCalledTimes(7)
  })

  it("recovers a failed batch with one request per approved slide without repeating prior batches", async () => {
    const invalid = JSON.stringify({ slides: [] })
    const singleSlides = validBatches[2].slides.map((entry) => JSON.stringify({ slides: [entry] }))
    const { options, provider } = runtime(
      JSON.stringify(validPlan),
      JSON.stringify(validBatches[0]),
      JSON.stringify(validBatches[1]),
      invalid, invalid,
      ...singleSlides,
    )
    const deck = await generateSlides("Runtime validation", undefined, {
      ...options, config: { ...config, maxRetries: 1 },
    })

    expect(deck.slides).toHaveLength(8)
    expect(deck.slides.map((slide) => slide.title)).toEqual(validGeneratedDeck.slides.map((slide) => slide.title))
    expect(provider.complete).toHaveBeenCalledTimes(7)
    expect(provider.complete).toHaveBeenNthCalledWith(2, expect.objectContaining({ batchIndex: 0 }))
    expect(provider.complete).toHaveBeenNthCalledWith(3, expect.objectContaining({ batchIndex: 1 }))
  })

  it("keeps all nine approved slides when the last batch falls back", async () => {
    const ninePlan = structuredClone(validPlan)
    ninePlan.slides = [
      ...ninePlan.slides.slice(0, 7),
      {
        ...ninePlan.slides[6],
        index: 7,
        type: "quote",
        layout: "quote-fact",
        purpose: "Öğrenilenleri tek bir merak cümlesinde pekiştirmek",
        keyMessage: "Her gözlem yeni bir soruya açılan kapıdır",
        visualIdea: "Açık bir soru etrafında birleşen gezegen gözlemleri",
      },
      { ...ninePlan.slides[7], index: 8 },
    ]
    const nineSlides = [
      ...validGeneratedDeck.slides.slice(0, 7),
      {
        ...validGeneratedDeck.slides[6],
        type: "quote" as const,
        layout: "quote-fact" as const,
        title: "Yeni soruların kapısı",
        bullets: ["Her gözlem yeni bir soruya açılan kapıdır."],
      },
      validGeneratedDeck.slides[7],
    ]
    const batches = [0, 3, 6].map((start) => ({
      slides: nineSlides.slice(start, start + 3).map((slide, offset) => ({
        index: start + offset,
        slide,
      })),
    }))
    const invalid = JSON.stringify({ slides: [] })
    const { options, provider } = runtime(
      JSON.stringify(ninePlan),
      JSON.stringify(batches[0]),
      JSON.stringify(batches[1]),
      invalid, invalid,
      invalid, invalid, invalid,
    )

    const deck = await generateSlides("Runtime validation", undefined, {
      ...options, config: { ...config, maxRetries: 1 },
    })

    expect(deck.slides).toHaveLength(9)
    expect(deck.slides.slice(0, 6).map((slide) => slide.title))
      .toEqual(nineSlides.slice(0, 6).map((slide) => slide.title))
    expect(deck.slides.slice(6).every((slide) => slide.contentSource === "plan-fallback"))
      .toBe(true)
    expect(deck.slides.every((slide) => slide.title && slide.bullets.length && slide.imagePrompt)).toBe(true)
    expect(provider.complete).toHaveBeenCalledTimes(8)
  })

  it.each([true, false])("runs a single targeted quality repair (recovers: %s)", async (recovers) => {
    const batches = structuredClone(validBatches)
    const target = batches[0].slides[1]
    target.slide.imagePrompt = ""
    const repaired = { slides: [recovers ? validBatches[0].slides[1] : target] }
    const { options, provider } = runtime(...[validPlan, ...batches, repaired].map((value) => JSON.stringify(value)))
    const result = generateSlides("Runtime validation", undefined, options)
    // A slide that stays weak after its repair no longer costs the whole deck.
    const deck = await result
    expect(deck.slides.map((slide) => slide.title)).toEqual(validGeneratedDeck.slides.map((slide) => slide.title))
    expect(provider.complete).toHaveBeenNthCalledWith(5, expect.objectContaining({ aiStage: "repair", attempt: 0 }))
    expect(provider.complete).toHaveBeenCalledTimes(5)
  })

  it("validates text regeneration as an allowed patch", async () => {
    const { options } = runtime(JSON.stringify({
      title: "Regenerated title",
      bullets: ["Regenerated bullet"],
      notes: "Regenerated notes",
    }))
    await expect(regenerateSlideText(slide, undefined, options)).resolves.toEqual({
      title: "Regenerated title",
      bullets: ["Regenerated bullet"],
      notes: "Regenerated notes",
    })
  })

  it("rejects unauthorized regeneration fields", async () => {
    const { options } = runtime(JSON.stringify({
      imagePrompt: "New image",
      id: "replacement-id",
    }))
    await expect(regenerateSlideImagePrompt(slide, undefined, options))
      .rejects.toMatchObject({ code: "AI_RESPONSE_INVALID" })
  })
})
