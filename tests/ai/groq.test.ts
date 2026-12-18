import { describe, expect, it, vi } from "vitest"
import {
  generateSlides,
  regenerateSlideImagePrompt,
  regenerateSlideText,
} from "../../lib/groq"
import type { AiConfig } from "../../server/ai/config"
import type { AiProvider } from "../../server/ai/executor"
import type { Slide } from "../../types/slide"
import { validGeneratedDeck, validPlan } from "../fixtures/presentation"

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

function runtime(...responses: string[]) {
  let index = 0
  const provider: AiProvider = { complete: vi.fn(async () => responses[Math.min(index++, responses.length - 1)]) }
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
    const { provider, options } = runtime(JSON.stringify(validPlan), JSON.stringify(validGeneratedDeck))

    const deck = await generateSlides("Runtime validation", undefined, options)
    expect(deck.slides).toHaveLength(8)
    expect(deck.slides[0]).not.toHaveProperty("id")
    expect(provider.complete).toHaveBeenCalledTimes(2)
  })

  it("rejects model-supplied IDs during generation", async () => {
    const { options } = runtime(
      JSON.stringify(validPlan),
      JSON.stringify({
        ...validGeneratedDeck,
        slides: validGeneratedDeck.slides.map((slide, index) => ({
          ...slide,
          ...(index === 0 ? { id: "model-controlled-id" } : {}),
        })),
      })
    )
    await expect(generateSlides("Runtime validation", undefined, options))
      .rejects.toMatchObject({ code: "AI_RESPONSE_INVALID" })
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
