import { describe, expect, it } from "vitest"
import {
  documentUpdateRequestSchema,
  generatedDeckSchema,
  slideDeckSchema,
  slideThemeSchema,
} from "../../server/validation/schemas"
import { LIMITS } from "../../server/validation/limits"
import { defaultTheme } from "../../lib/slideThemes"
import { buildSlidesArtifactEnvelope, extractSlidesStateFromDoc } from "../../lib/artifacts/slidesArtifact"

const documentId = "123e4567-e89b-42d3-a456-426614174000"
const validSlide = {
  id: "slide-1",
  title: "Valid title",
  bullets: ["First bullet"],
  imagePrompt: "A clean illustration",
  layout: "text-left" as const,
}
const validDeck = {
  id: documentId,
  title: "Valid deck",
  themeName: "Default" as const,
  slides: [validSlide],
}

describe("runtime schemas", () => {
  it("accepts a valid deck and theme", () => {
    expect(slideDeckSchema.parse(validDeck)).toEqual(validDeck)
    expect(slideThemeSchema.parse(defaultTheme).name).toBe("Modern")
  })

  it.each([
    ["missing required field", { ...validDeck, title: undefined }],
    ["invalid field type", { ...validDeck, slides: "invalid" }],
    ["invalid layout", { ...validDeck, slides: [{ ...validSlide, layout: "center" }] }],
    ["invalid theme", { ...validDeck, themeName: "InjectedTheme" }],
    ["empty slide title", { ...validDeck, slides: [{ ...validSlide, title: "" }] }],
    ["invalid nested object", { ...validDeck, slides: [{ ...validSlide, style: { ownerId: "x" } }] }],
  ])("rejects %s", (_name, value) => {
    expect(slideDeckSchema.safeParse(value).success).toBe(false)
  })

  it("rejects duplicate slide IDs", () => {
    expect(slideDeckSchema.safeParse({
      ...validDeck,
      slides: [validSlide, { ...validSlide, title: "Second" }],
    }).success).toBe(false)
  })

  it("rejects excessive slide count and oversized content", () => {
    const slides = Array.from({ length: LIMITS.slideCount + 1 }, (_, index) => ({
      ...validSlide,
      id: `slide-${index}`,
    }))
    expect(slideDeckSchema.safeParse({ ...validDeck, slides }).success).toBe(false)
    expect(slideDeckSchema.safeParse({
      ...validDeck,
      slides: [{ ...validSlide, title: "x".repeat(LIMITS.slideTitleCharacters + 1) }],
    }).success).toBe(false)
  })

  it("rejects unexpected server-controlled fields", () => {
    expect(documentUpdateRequestSchema.safeParse({
      slides: [validSlide],
      ownerId: "attacker",
      version: 99,
    }).success).toBe(false)
  })

  it("rejects IDs in newly generated AI slides", () => {
    expect(generatedDeckSchema.safeParse({
      title: "Generated",
      themeName: "Default",
      slides: [{ ...validSlide, id: "model-controlled" }],
    }).success).toBe(false)
  })

  it("normalizes legacy raw slides and artifact history without destructive writes", () => {
    const legacy = extractSlidesStateFromDoc({
      id: documentId,
      title: "Legacy",
      themeName: "OldTheme",
      content: {
        artifact: {
          id: documentId,
          type: "slides",
          version: 1,
          state: {
            deck: {
              title: "Legacy",
              themeName: "OldTheme",
              slides: [{ id: 7, title: "Old", bullets: [1], imagePrompt: "legacy", layout: "old-layout" }],
            },
            history: [{ title: "Older", themeName: "Default", slides: [validSlide] }],
          },
        },
      },
    })
    expect(legacy.state.deck.slides[0]).toMatchObject({ id: "7", title: "Old", bullets: ["1"] })
    expect(legacy.state.deck.slides[0].layout).toBe("text-image")
    expect(legacy.state.deck.themeName).toBe("Default")
    expect(legacy.state.past).toHaveLength(1)
  })

  it("normalizes missing and duplicate legacy IDs deterministically", () => {
    const legacyDocument = {
      id: documentId,
      title: "Legacy",
      themeName: "Default",
      content: [
        { title: "Missing", bullets: [], imagePrompt: "" },
        { id: "same", title: "First", bullets: [], imagePrompt: "" },
        { id: "same", title: "Duplicate", bullets: [], imagePrompt: "" },
      ],
    }
    const first = extractSlidesStateFromDoc(legacyDocument).state.deck.slides.map((slide) => slide.id)
    const second = extractSlidesStateFromDoc(legacyDocument).state.deck.slides.map((slide) => slide.id)
    expect(first).toEqual(["legacy-slide-1", "same", "same-duplicate-3"])
    expect(second).toEqual(first)
  })

  it("preserves the last command id for idempotent chat replays", () => {
    const content = buildSlidesArtifactEnvelope({
      docId: documentId,
      title: validDeck.title,
      themeName: validDeck.themeName,
      state: { deck: validDeck, past: [], future: [] },
      commandId: "cmd-123",
    })
    const extracted = extractSlidesStateFromDoc({
      id: documentId,
      title: validDeck.title,
      themeName: validDeck.themeName,
      content,
    })
    expect(extracted.artifact?.meta?.lastCommandId).toBe("cmd-123")
  })
})
