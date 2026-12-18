import { describe, expect, it } from "vitest"
import { applyChatCommand } from "../../server/ai/chatCommands"
import { runDeckChatCommand } from "../../lib/deckChat"
import { chatCommandSchema, type SlideDeck } from "../../server/validation/schemas"
import type { AiConfig } from "../../server/ai/config"
import type { AiProvider } from "../../server/ai/executor"
import { pushSnapshot, undoState, redoState } from "../../lib/artifacts/slidesArtifact"
import { validGeneratedDeck, validPlan } from "../fixtures/presentation"

const deckId = "123e4567-e89b-42d3-a456-426614174000"
function makeDeck(count = 3): SlideDeck {
  return {
    id: deckId,
    title: "Deck",
    themeName: "Default",
    slides: Array.from({ length: count }, (_, index) => ({
      id: `slide-${index + 1}`,
      title: `Title ${index + 1}`,
      bullets: [`Bullet ${index + 1}`],
      imagePrompt: `Prompt ${index + 1}`,
      layout: "text-left",
      notes: `Notes ${index + 1}`,
    })),
  }
}

const aiConfig: AiConfig = {
  apiKey: "test",
  model: "test",
  requestTimeoutMs: 100,
  totalTimeoutMs: 500,
  maxRetries: 0,
  retryDelayMs: 0,
  maxOutputTokens: 1_000,
  maxResponseBytes: 100_000,
}

describe("typed chat commands", () => {
  it("generates a validated multi-slide presentation for an empty deck with server IDs", async () => {
    const deck = makeDeck(0)
    let call = 0
    const provider: AiProvider = {
      complete: async () => JSON.stringify(call++ === 0 ? validPlan : validGeneratedDeck),
    }
    let id = 0
    const result = await runDeckChatCommand({
      userText: "Bir sunum oluştur",
      deck,
      messages: [],
      ai: { provider, config: aiConfig },
      idFactory: () => `server-slide-${++id}`,
    })
    expect(result.updatedDeck).toMatchObject({
      id: deck.id,
      title: validGeneratedDeck.title,
      slides: validGeneratedDeck.slides.map((slide, index) => ({
        id: `server-slide-${index + 1}`,
        title: slide.title,
      })),
    })
  })

  it("updates only one title", () => {
    const deck = makeDeck()
    const result = applyChatCommand(deck, {
      type: "UPDATE_SLIDE_TITLE",
      assistantText: "Updated",
      slideId: "slide-2",
      title: "New title",
    })
    expect(result.deck.slides[1]).toEqual({ ...deck.slides[1], title: "New title" })
    expect(result.deck.slides[0]).toEqual(deck.slides[0])
  })

  it("updates content without changing ID, layout, or order", () => {
    const deck = makeDeck()
    const result = applyChatCommand(deck, {
      type: "UPDATE_SLIDE_CONTENT",
      assistantText: "Updated",
      slideId: "slide-1",
      bullets: ["New bullet"],
    })
    expect(result.deck.slides.map((slide) => slide.id)).toEqual(deck.slides.map((slide) => slide.id))
    expect(result.deck.slides[0]).toMatchObject({ id: "slide-1", layout: "text-left", bullets: ["New bullet"] })
  })

  it("updates all titles while preserving count, order, and every other field", () => {
    const deck = makeDeck(10)
    const result = applyChatCommand(deck, {
      type: "UPDATE_ALL_TITLES",
      assistantText: "Updated",
      updates: deck.slides.map((slide, index) => ({ slideId: slide.id, title: `New ${index}` })),
    })
    expect(result.deck.slides).toHaveLength(10)
    expect(result.deck.slides.map((slide) => slide.id)).toEqual(deck.slides.map((slide) => slide.id))
    expect(result.deck.slides[5]).toEqual({ ...deck.slides[5], title: "New 5" })
  })

  it.each([
    ["unknown slide", { type: "UPDATE_SLIDE_TITLE", assistantText: "x", slideId: "missing", title: "x" }],
    ["invalid reorder", { type: "REORDER_SLIDES", assistantText: "x", slideIds: ["slide-1"] }],
  ])("rejects %s without mutating the deck", (_name, command) => {
    const deck = makeDeck()
    const before = structuredClone(deck)
    expect(() => applyChatCommand(deck, chatCommandSchema.parse(command))).toThrowError(
      expect.objectContaining({ code: "AI_INVALID_COMMAND" })
    )
    expect(deck).toEqual(before)
  })

  it("rejects missing IDs, duplicate IDs, unauthorized fields, and unknown commands", () => {
    expect(chatCommandSchema.safeParse({ type: "UPDATE_SLIDE_TITLE", assistantText: "x", title: "x" }).success).toBe(false)
    expect(chatCommandSchema.safeParse({
      type: "UPDATE_ALL_TITLES",
      assistantText: "x",
      updates: [{ slideId: "slide-1", title: "a" }, { slideId: "slide-1", title: "b" }],
    }).success).toBe(false)
    expect(chatCommandSchema.safeParse({
      type: "UPDATE_SLIDE_TITLE",
      assistantText: "x",
      slideId: "slide-1",
      title: "x",
      ownerId: "attacker",
    }).success).toBe(false)
    expect(chatCommandSchema.safeParse({ type: "REPLACE_DECK", assistantText: "x" }).success).toBe(false)
  })

  it("supports explicit add and delete with server-side IDs", () => {
    const deck = makeDeck(2)
    const added = applyChatCommand(deck, {
      type: "ADD_SLIDE",
      assistantText: "Added",
      afterSlideId: "slide-1",
      slide: { title: "Added", bullets: ["New"], imagePrompt: "New prompt" },
    }, () => "server-id")
    expect(added.deck.slides.map((slide) => slide.id)).toEqual(["slide-1", "server-id", "slide-2"])
    const deleted = applyChatCommand(added.deck, {
      type: "DELETE_SLIDE",
      assistantText: "Deleted",
      slideId: "server-id",
    })
    expect(deleted.deck).toEqual(deck)
  })

  it("changes theme without changing slides", () => {
    const deck = makeDeck()
    const result = applyChatCommand(deck, { type: "UPDATE_THEME", assistantText: "Theme", themeName: "Dark" })
    expect(result.deck.themeName).toBe("Dark")
    expect(result.deck.slides).toEqual(deck.slides)
  })

  it("preserves undo and redo snapshots", () => {
    const deck = makeDeck()
    const updated = applyChatCommand(deck, {
      type: "UPDATE_SLIDE_TITLE",
      assistantText: "Updated",
      slideId: "slide-1",
      title: "Changed",
    }).deck
    const state = pushSnapshot({ deck: updated, past: [], future: [] }, deck)
    expect(undoState(state).deck).toEqual(deck)
    expect(redoState(undoState(state)).deck).toEqual(updated)
  })

  it("prevents the 10-to-3 all-title-update slide loss regression", async () => {
    const deck = makeDeck(10)
    const response = JSON.stringify({
      type: "UPDATE_ALL_TITLES",
      assistantText: "Updated",
      updates: deck.slides.slice(0, 3).map((slide) => ({ slideId: slide.id, title: "Changed" })),
    })
    const provider: AiProvider = { complete: async () => response }
    await expect(runDeckChatCommand({
      userText: "Tüm başlıkları güncelle",
      deck,
      messages: [],
      ai: { provider, config: aiConfig },
    })).rejects.toMatchObject({ code: "AI_INVALID_COMMAND" })
    expect(deck.slides).toHaveLength(10)
    expect(deck.slides.map((slide) => slide.title)).toEqual(makeDeck(10).slides.map((slide) => slide.title))
  })
})
