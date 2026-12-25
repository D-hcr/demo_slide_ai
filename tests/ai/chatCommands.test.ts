import { describe, expect, it, vi } from "vitest"
import { applyChatCommand } from "../../server/ai/chatCommands"
import { runDeckChatCommand } from "../../lib/deckChat"
import { chatCommandSchema, type SlideDeck } from "../../server/validation/schemas"
import type { AiConfig } from "../../server/ai/config"
import type { AiProvider } from "../../server/ai/executor"
import { pushSnapshot, undoState, redoState } from "../../lib/artifacts/slidesArtifact"
import { validBatches, validGeneratedDeck, validPlan } from "../fixtures/presentation"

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
  it("adds slides without regenerating the deck, falling back to an outline when AI fails", async () => {
    const deck = makeDeck(9)
    let nextId = 0
    const provider: AiProvider = {
      complete: vi.fn(async () => { throw new Error("planner must not run") }),
    }
    const result = await runDeckChatCommand({
      userText: "Sonuna 2 slayt daha ekle",
      deck,
      messages: [],
      ai: { provider, config: aiConfig },
      idFactory: () => `server-slide-${++nextId}`,
    })
    expect(result.updatedDeck?.slides).toHaveLength(11)
    expect(result.updatedDeck?.slides.slice(-2).every((slide) =>
      slide.id.startsWith("server-slide-") &&
      slide.elements && slide.elements.length > 0 &&
      slide.bullets.length === 3 && slide.imagePrompt.includes("no text"),
    )).toBe(true)
    expect(provider.complete).toHaveBeenCalledTimes(1)
    expect(result.updatedDeck?.slides.slice(0, 9)).toEqual(deck.slides)
    expect(result.assistantText).toContain("taslak maddeler")
  })

  it("routes duplicate, delete, move, theme and layout commands deterministically", async () => {
    const deck = makeDeck(3)
    const duplicate = await runDeckChatCommand({ userText: "2. slaytı çoğalt", deck, messages: [] })
    expect(duplicate.updatedDeck?.slides.map((slide) => slide.title)).toEqual([
      "Title 1", "Title 2", "Title 2 — Kopya", "Title 3",
    ])
    const moved = await runDeckChatCommand({ userText: "3. slaytı yukarı taşı", deck, messages: [] })
    expect(moved.updatedDeck?.slides.map((slide) => slide.id)).toEqual(["slide-1", "slide-3", "slide-2"])
    const deleted = await runDeckChatCommand({ userText: "2. slaytı sil", deck, messages: [] })
    expect(deleted.updatedDeck?.slides.map((slide) => slide.id)).toEqual(["slide-1", "slide-3"])
    const themed = await runDeckChatCommand({ userText: "Temayı Modern yap", deck, messages: [] })
    expect(themed.updatedDeck?.themeName).toBe("Modern")
    const laidOut = await runDeckChatCommand({ userText: "Layout'u karşılaştırma yap", deck, messages: [], activeSlideId: "slide-3" })
    expect(laidOut.updatedDeck?.slides.at(-1)?.layout).toBe("comparison")
  })

  it("routes a single-slide content update without touching other slides", async () => {
    const deck = makeDeck(3)
    const provider: AiProvider = {
      complete: vi.fn(async () => JSON.stringify({
        title: "Güncellenen başlık",
        bullets: ["Yeni içerik 1", "Yeni içerik 2", "Yeni içerik 3"],
        notes: "Güncellenen notlar",
      })),
    }
    const result = await runDeckChatCommand({
      userText: "2. slaytın içeriğini değiştir",
      deck,
      messages: [],
      ai: { provider, config: aiConfig },
    })
    expect(result.updatedDeck?.slides[1]).toMatchObject({
      id: "slide-2",
      title: "Güncellenen başlık",
      bullets: ["Yeni içerik 1", "Yeni içerik 2", "Yeni içerik 3"],
    })
    expect(result.updatedDeck?.slides[0]).toEqual(deck.slides[0])
    expect(result.updatedDeck?.slides[2]).toEqual(deck.slides[2])
  })

  it("does not treat negated destructive language as a direct mutation", async () => {
    const deck = makeDeck(3)
    const provider: AiProvider = {
      complete: vi.fn(async () => JSON.stringify({ type: "NO_CHANGE", assistantText: "İşlem yapılmadı." })),
    }
    const result = await runDeckChatCommand({
      userText: "2. slaytı silme",
      deck,
      messages: [],
      ai: { provider, config: aiConfig },
    })
    expect(result.updatedDeck).toBeNull()
    expect(deck.slides).toHaveLength(3)
    expect(provider.complete).not.toHaveBeenCalled()
  })

  it("generates a validated multi-slide presentation for an empty deck with server IDs", async () => {
    const deck = makeDeck(0)
    let call = 0
    const responses = [validPlan, ...validBatches]
    const provider: AiProvider = {
      complete: async () => JSON.stringify(responses[call++]),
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
      title: validGeneratedDeck.slides[0].title,
      slides: validGeneratedDeck.slides.map((slide, index) => ({
        id: `server-slide-${index + 1}`,
        title: slide.title,
      })),
    })
  })

  it("records the audience and tone the user wrote when a deck is created from chat", async () => {
    let call = 0
    const responses = [validPlan, ...validBatches]
    const result = await runDeckChatCommand({
      userText: "Konu: Bulut bilişim temelleri. Hedef kitle: Yeni başlayan. Ton: Anlaşılır. Sunum oluştur.",
      deck: makeDeck(0),
      messages: [],
      ai: { provider: { complete: async () => JSON.stringify(responses[call++]) }, config: aiConfig },
    })
    expect(result.updatedDeck).toMatchObject({
      audience: "Yeni başlayan",
      tone: "Anlaşılır",
      meta: { topic: "Bulut bilişim temelleri", audience: "Yeni başlayan", tone: "Anlaşılır" },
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
