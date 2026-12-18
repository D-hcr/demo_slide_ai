import { describe, expect, it } from "vitest"
import { buildDocumentUpdatePayload, canonicalizeDeck } from "../../lib/presentation/canonical"
import { documentUpdateRequestSchema } from "../../server/validation/schemas"

const deck = canonicalizeDeck({
  id: "123e4567-e89b-42d3-a456-426614174000",
  title: "Güneş Sistemi",
  language: "tr",
  aspectRatio: "16:9",
  themeName: "Education",
  meta: { topic: "", audience: "Ortaokul", tone: "" },
  slides: [{
    id: "slide-1",
    type: "content",
    title: "Gezegenler",
    bullets: ["  Kayalık gezegenler  ", "", "Gaz devleri"],
    imagePrompt: "Unique educational Solar System scene",
    layout: "text-image",
  }],
})

describe("canonical presentation model", () => {
  it("normalizes legacy content into editable bounded elements", () => {
    expect(deck.aspectRatio).toBe("16:9")
    expect(deck.slides[0].elements?.map((element) => element.type)).toEqual(["text", "list", "image"])
    expect(deck.slides[0].elements?.every((element) => element.x + element.width <= 1)).toBe(true)
  })

  it("cleans empty form fields and carries the optimistic version", () => {
    const payload = buildDocumentUpdatePayload(deck, 7)
    expect(payload.version).toBe(7)
    expect(payload.meta).toEqual({ audience: "Ortaokul" })
    expect(payload.slides[0].bullets).toEqual(["Kayalık gezegenler", "Gaz devleri"])
    expect(documentUpdateRequestSchema.safeParse(payload).success).toBe(true)
  })

  it("rejects a normal save without a version", () => {
    const payload = buildDocumentUpdatePayload(deck, 7)
    const withoutVersion: Record<string, unknown> = { ...payload }
    delete withoutVersion.version
    expect(documentUpdateRequestSchema.safeParse(withoutVersion).success).toBe(false)
  })
})
