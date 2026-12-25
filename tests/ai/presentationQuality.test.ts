import { describe, expect, it } from "vitest"
import { analyzePresentationQuality, problematicSlideIndexes } from "../../server/ai/presentationQuality"
import { presentationPlanSchema, generatedDeckSchema } from "../../server/validation/schemas"
import { validGeneratedDeck, validPlan } from "../fixtures/presentation"

describe("presentation planner, composer and quality contracts", () => {
  it("accepts a coherent 8-slide Turkish plan and composed deck", () => {
    expect(presentationPlanSchema.parse(validPlan).slides).toHaveLength(8)
    const deck = generatedDeckSchema.parse(validGeneratedDeck)
    expect(deck.language).toBe("tr")
    expect(analyzePresentationQuality(deck)).toEqual([])
  })

  it("normalizes a strictly sequential one-based provider plan but rejects arbitrary indexes", () => {
    const oneBased = {
      ...validPlan,
      slides: validPlan.slides.map((slide, index) => ({ ...slide, index: index + 1 })),
    }
    expect(presentationPlanSchema.parse(oneBased).slides.map((slide) => slide.index))
      .toEqual(validPlan.slides.map((_, index) => index))
    expect(presentationPlanSchema.safeParse({
      ...validPlan,
      slides: validPlan.slides.map((slide) => ({ ...slide, index: 7 })),
    }).success).toBe(false)
  })

  it("normalizes only the controlled type and layout aliases", () => {
    const aliasPlan = {
      ...validPlan,
      slides: validPlan.slides.map((slide, index) => index === 0
        ? (() => {
            const rest = { ...slide } as Record<string, unknown>
            delete rest.type
            delete rest.layout
            return { ...rest, slideType: "cover", slideLayout: "cover" }
          })()
        : slide),
    }
    const parsed = presentationPlanSchema.parse(aliasPlan)
    expect(parsed.slides[0]).toMatchObject({ index: 0, type: "title", layout: "title-cover" })
  })

  it("requires layout variety and unique image prompts", () => {
    const weak = {
      ...validGeneratedDeck,
      slides: validGeneratedDeck.slides.map((slide) => ({
        ...slide,
        layout: "text-image" as const,
        imagePrompt: validGeneratedDeck.slides[0].imagePrompt,
      })),
    }
    const issues = analyzePresentationQuality(weak)
    expect(issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(["LAYOUT_VARIETY", "VISUAL_PROMPT"]))
    expect(problematicSlideIndexes(issues)).toHaveLength(8)
  })

  it("detects duplicate, overly short and overflow-risk content", () => {
    const weak = structuredClone(validGeneratedDeck)
    weak.slides[2].title = weak.slides[1].title
    weak.slides[3].bullets = ["Kısa"]
    weak.slides[4].bullets = ["x".repeat(181), "İkinci madde"]
    const codes = analyzePresentationQuality(weak).map((issue) => issue.code)
    expect(codes).toEqual(expect.arrayContaining(["DUPLICATE_TITLE", "CONTENT_TOO_THIN", "OVERFLOW_RISK"]))
  })
})
