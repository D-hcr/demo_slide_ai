import { describe, expect, it, vi } from "vitest"
import { runDeckChatCommand } from "../../lib/deckChat"
import { classifyCommand } from "../../server/ai/commandRouter"
import { pushSnapshot, undoState, redoState, deletedSlides, type SlidesState } from "../../lib/artifacts/slidesArtifact"
import { canonicalizeSlide } from "../../lib/presentation/canonical"
import { DEFAULT_CUSTOM_THEME } from "../../lib/theme/customTheme"
import type { SlideDeck } from "../../server/validation/schemas"
import type { AiConfig } from "../../server/ai/config"
import type { AiProvider } from "../../server/ai/executor"

const aiConfig: AiConfig = {
  apiKey: "test", model: "test", requestTimeoutMs: 100, totalTimeoutMs: 500,
  maxRetries: 0, retryDelayMs: 0, maxOutputTokens: 4_000, maxResponseBytes: 100_000,
}

function makeDeck(count = 10): SlideDeck {
  return {
    id: "123e4567-e89b-42d3-a456-426614174000",
    title: "Bulut bilişim temelleri",
    themeName: "Modern",
    meta: { topic: "Bulut bilişim temelleri" },
    slides: Array.from({ length: count }, (_, index) => canonicalizeSlide({
      id: `slide-${index + 1}`,
      title: index === 8 ? "Yeni bölüm: Bulut bilişim temelleri" : `Başlık ${index + 1}`,
      bullets: [`Madde ${index + 1}a`, `Madde ${index + 1}b`, `Madde ${index + 1}c`],
      imagePrompt: `Prompt ${index + 1}`,
      imageUrl: `https://image.pollinations.ai/prompt/${index + 1}`,
      layout: "text-image",
    })),
  }
}

const reply = (value: unknown) => ({ complete: vi.fn(async () => JSON.stringify(value)) }) satisfies AiProvider
const failing = () => ({ complete: vi.fn(async (): Promise<string> => { throw new Error("no model call expected") }) })

function run(userText: string, deck: SlideDeck, extra: Partial<Parameters<typeof runDeckChatCommand>[0]> = {}) {
  let id = 0
  return runDeckChatCommand({
    userText, deck, messages: [],
    ai: { provider: failing(), config: aiConfig },
    idFactory: () => `new-${++id}`,
    ...extra,
  })
}

/** Mirrors what the chat route persists, including the version counter. */
function persist(state: SlidesState & { version: number }, result: Awaited<ReturnType<typeof runDeckChatCommand>>) {
  if (!result.updatedDeck) return state
  const next = result.historyAction === "undo" ? undoState(state)
    : result.historyAction === "redo" ? redoState(state)
      : pushSnapshot({ ...state, deck: result.updatedDeck }, state.deck)
  return { ...next, version: state.version + 1 }
}

function expectOthersUntouched(before: SlideDeck, after: SlideDeck, changedId: string) {
  expect(after.slides.filter((slide) => slide.id !== changedId))
    .toEqual(before.slides.filter((slide) => slide.id !== changedId))
}

describe("command router: acceptance phrases", () => {
  const deck = makeDeck()

  it.each([
    ["9. slaydın başlığını değiştir", "update_slide_title", "slide-9"],
    ["9. slaytta Yeni Bölüm yazısını kaldır", "update_slide_title", "slide-9"],
    ["9. slaytta başlıkta yazan Yeni Bölüm yazısını kaldır, sadece Bulut bilişim temelleri kalsın", "update_slide_title", "slide-9"],
    ["9. slaydın başlığını “Bulut bilişim temelleri” yap", "update_slide_title", "slide-9"],
    ["9. slaytın başlığını kaldır", "update_slide_title", "slide-9"],
    ["9. slaydın başlığını sil", "update_slide_title", "slide-9"],
    ["9. slaytta sadece Bulut bilişim temelleri kalsın", "update_slide_title", "slide-9"],
    ["9. slaytı sil", "delete_slide", "slide-9"],
    ["9. slaytı kaldır", "delete_slide", "slide-9"],
    ["9. slaytı yok et", "delete_slide", "slide-9"],
    ["slayt 9'u sil", "delete_slide", "slide-9"],
    ["son slaytı siler misin?", "delete_slide", "slide-10"],
    ["9. slaytta görseli yenile", "regenerate_slide_image", "slide-9"],
    ["9. slayttaki görseli kaldır", "remove_slide_image", "slide-9"],
    ["9. slaytın metnini yenile", "regenerate_slide_text", "slide-9"],
    ["9. slaytı çoğalt", "duplicate_slide", "slide-9"],
    ["9. slaytı yukarı taşı", "move_slide", "slide-9"],
    ["9. slaytta 2. maddeyi sil", "update_slide_content", "slide-9"],
  ])("%s → %s", (text, type, slideId) => {
    expect(classifyCommand(text, deck)).toMatchObject({ type, slideId })
  })

  it.each([
    ["sonuna 2 slayt ekle", "add_slides"],
    ["Sonuna 2 slayt daha ekle", "add_slides"],
    ["10. slaytı geri getir", "restore_slide"],
    ["Temayı Editorial yap", "set_theme"],
    ["geri al", "undo"],
    ["ileri al", "redo"],
  ])("%s → %s", (text, type) => {
    expect(classifyCommand(text, deck).type).toBe(type)
  })

  it.each([
    "hayır yok şu an", "tamam", "vazgeçtim", "istemiyorum", "yok gerek yok",
    "9. slaytı silme", "9. slaytı silmek istemiyorum", "sakın 9. slaytı silme",
    "9. slayttaki görseldeki yazıyı kaldır", "9. slaytta Bulut kısmını kaldır", "9. slaytta kaldır",
    "görseli kaldır", "bunu sil", "tüm slaytları sil", "3 ve 4. slaytı sil", "12. slaytı sil",
    "bu slaytı yenile", "slaytı nasıl silerim?", "PDF indir",
  ])("never mutates on: %s", async (text) => {
    expect(classifyCommand(text, deck).type).toBe("none")
    const provider = failing()
    const result = await run(text, deck, { ai: { provider, config: aiConfig } })
    expect(result.updatedDeck).toBeNull()
    expect(provider.complete).not.toHaveBeenCalled()
  })

  it("asks which of title change or deletion was meant", async () => {
    const result = await run("9. slaytta kaldır", deck)
    expect(result.assistantText).toBe("9. slaydın başlığını mı değiştireyim, yoksa slaydı mı sileyim?")
  })

  it("does not generate a deck from conversation on an empty document", async () => {
    const provider = failing()
    const result = await run("hayır yok şu an", makeDeck(0), { ai: { provider, config: aiConfig } })
    expect(result.updatedDeck).toBeNull()
    expect(provider.complete).not.toHaveBeenCalled()
  })

  it.each([
    "5. slaydın görselini yenile",
    "Bu slayt için daha modern bir görsel üret",
  ])("regenerates a picture for: %s", (text) => {
    expect(classifyCommand(text, deck, { activeSlideId: "slide-5" }))
      .toEqual({ type: "regenerate_slide_image", slideId: "slide-5" })
  })

  it("removes only the open slide's picture for 'Görseli kaldır'", async () => {
    const result = await run("Görseli kaldır", deck, { activeSlideId: "slide-4" })
    const after = result.updatedDeck!
    expect(after.slides).toHaveLength(deck.slides.length)
    expectOthersUntouched(deck, after, "slide-4")
    const slide = after.slides[3]
    expect(slide.title).toBe(deck.slides[3].title)
    expect(slide.bullets).toEqual(deck.slides[3].bullets)
    expect(slide.imageUrl).toBeUndefined()
    expect(slide.elements?.find((element) => element.type === "image")).toMatchObject({ hidden: true })
    expect(slide.elements?.find((element) => element.type === "list")).toMatchObject({ x: 0.07, width: 0.86 })
  })

  it("gives a removed picture its place back and changes nothing else when regenerating", async () => {
    const removed = (await run("Görseli kaldır", deck, { activeSlideId: "slide-4" })).updatedDeck!
    const provider = reply({ imagePrompt: "A modern data center with glowing racks, wide shot, no text, no labels, no watermark, no logos" })
    const result = await run("Bu slayt için daha modern bir görsel üret", removed, {
      activeSlideId: "slide-4", ai: { provider, config: aiConfig },
    })
    const slide = result.updatedDeck!.slides[3]
    expect(slide.elements).toEqual(deck.slides[3].elements?.map((element) => element.type === "image"
      ? { ...element, imagePrompt: slide.imagePrompt, imageUrl: undefined, imageFallback: false }
      : element))
    expectOthersUntouched(deck, result.updatedDeck!, "slide-4")
    expect(JSON.stringify(provider.complete.mock.calls[0])).toContain("daha modern")
  })

  it("needs the open slide for 'bu slaytı yenile'", () => {
    expect(classifyCommand("bu slaytı yenile", deck, { activeSlideId: "slide-4" }))
      .toEqual({ type: "regenerate_slide_text", slideId: "slide-4" })
  })
})

describe("command execution: mutation, isolation, count, version", () => {
  const start = () => ({ deck: makeDeck(), past: [], future: [], version: 1 }) as SlidesState & { version: number }

  it("edits only the title element of the 9th slide", async () => {
    const state = start()
    const result = await run("9. slaytta başlıkta yazan Yeni Bölüm yazısını kaldır, sadece Bulut bilişim temelleri kalsın", state.deck)
    const next = persist(state, result)
    const [before, after] = [state.deck.slides[8], next.deck.slides[8]]
    expect(after).toEqual({
      ...before,
      title: "Bulut bilişim temelleri",
      elements: before.elements!.map((element) =>
        element.text === before.title ? { ...element, text: "Bulut bilişim temelleri" } : element),
    })
    expectOthersUntouched(state.deck, next.deck, "slide-9")
    expect(next.deck.slides).toHaveLength(10)
    expect(next.version).toBe(2)
    expect(result.assistantText).toContain("Hedef: 9. slayt")
    expect(result.assistantText).toContain("Önceki: “Yeni bölüm: Bulut bilişim temelleri”")
    expect(result.assistantText).toContain("Yeni: “Bulut bilişim temelleri”")
    expect(result.assistantText).toContain("Slayt sayısı: 10")
  })

  it("removes a phrase from the title and tidies the separator", async () => {
    const result = await run("9. slaytta Yeni Bölüm yazısını kaldır", makeDeck())
    expect(result.updatedDeck?.slides[8].title).toBe("Bulut bilişim temelleri")
    expect(result.updatedDeck?.slides).toHaveLength(10)
  })

  it("falls back to the deck title instead of leaving an empty title", async () => {
    const result = await run("2. slaytın başlığını kaldır", makeDeck())
    expect(result.updatedDeck?.slides[1].title).toBe("Bulut bilişim temelleri")
  })

  it("asks the model only for a title when no new value is given", async () => {
    const provider = reply({ type: "UPDATE_SLIDE_TITLE", assistantText: "ok", slideId: "slide-9", title: "Buluta ilk adım" })
    const deck = makeDeck()
    const result = await run("9. slaydın başlığını değiştir", deck, { ai: { provider, config: aiConfig } })
    expect(result.updatedDeck?.slides[8]).toMatchObject({ id: "slide-9", title: "Buluta ilk adım", bullets: deck.slides[8].bullets })
    expectOthersUntouched(deck, result.updatedDeck!, "slide-9")
  })

  it.each([
    "9. slaytta Bulut yazısı ile ilgili kısmı sil",
    "9. slaytın metnini yenile",
    "9. slaytta 2. maddeyi sil",
  ])("never renames the slide for a content request: %s", async (text) => {
    const deck = makeDeck()
    const provider = reply({ title: "Model başlığı değiştirdi", bullets: ["x", "y", "z"] })
    const result = await run(text, deck, { ai: { provider, config: aiConfig } })
    expect(result.updatedDeck?.slides[8]).toMatchObject({ id: "slide-9", title: deck.slides[8].title, bullets: ["x", "y", "z"] })
    expect(result.updatedDeck?.slides).toHaveLength(10)
    expectOthersUntouched(deck, result.updatedDeck!, "slide-9")
  })

  it("never lets the model delete or add a slide", async () => {
    const provider = reply({ type: "DELETE_SLIDE", assistantText: "ok", slideId: "slide-9" })
    await expect(run("9. slaytı daha iyi yap", makeDeck(), { ai: { provider, config: aiConfig } }))
      .rejects.toMatchObject({ code: "AI_INVALID_COMMAND" })
  })

  it("adds exactly two slides with AI content at the end", async () => {
    const slide = (title: string) => ({ title, bullets: ["a1", "b2", "c3"], imagePrompt: `${title} scene, no text` })
    const provider = reply({ slides: [slide("Maliyet yönetimi"), slide("Güvenlik paylaşımı")] })
    const state = start()
    const result = await run("sonuna 2 slayt ekle", state.deck, { ai: { provider, config: aiConfig } })
    const next = persist(state, result)
    expect(next.deck.slides).toHaveLength(12)
    expect(next.deck.slides.slice(0, 10)).toEqual(state.deck.slides)
    expect(next.deck.slides.slice(10).map((item) => item.title)).toEqual(["Maliyet yönetimi", "Güvenlik paylaşımı"])
    expect(next.version).toBe(2)
  })

  it("deletes, restores the same slide ID at the same place, and supports undo/redo", async () => {
    const initial = start()
    const deleted = persist(initial, await run("10. slaytı sil", initial.deck))
    expect(deleted.deck.slides).toHaveLength(9)
    expect(deletedSlides(deleted).map((entry) => entry.slide.id)).toEqual(["slide-10"])

    const restoreResult = await run("10. slaytı geri getir", deleted.deck, { history: deleted })
    const restored = persist(deleted, restoreResult)
    expect(restored.deck.slides).toEqual(initial.deck.slides)
    expect(restored.version).toBe(3)

    // A second restore has nothing left to bring back and must not invent a slide.
    const again = await run("10. slaytı geri getir", restored.deck, { history: restored })
    expect(again.updatedDeck).toBeNull()
    expect(again.assistantText).toContain("Geri getiremedim")

    const undone = persist(deleted, await run("geri al", deleted.deck, { history: deleted }))
    expect(undone.deck.slides).toEqual(initial.deck.slides)
    const redone = persist(undone, await run("ileri al", undone.deck, { history: undone }))
    expect(redone.deck.slides).toHaveLength(9)
  })

  it("restores from the trash after the undo window has moved on", async () => {
    let state = persist(start(), await run("3. slaytı sil", makeDeck()))
    state = { ...state, past: [], future: [] }
    const result = await run("sildiğim slaytı geri getir", state.deck, { history: state })
    expect(result.updatedDeck?.slides[2].id).toBe("slide-3")
  })

  it("explains why a restore is impossible", async () => {
    const empty = await run("10. slaytı geri getir", makeDeck(), { history: { past: [], future: [] } })
    expect(empty.updatedDeck).toBeNull()
    expect(empty.assistantText).toContain("silinmiş bir slayt kaydı yok")
    const state = persist(start(), await run("3. slaytı sil", makeDeck()))
    const wrong = await run("7. slaytı geri getir", state.deck, { history: state })
    expect(wrong.updatedDeck).toBeNull()
    expect(wrong.assistantText).toContain("3. sıradaki")
  })

  it("regenerates only the current slide", async () => {
    const provider = reply({ title: "Yeni 4", bullets: ["x", "y", "z"], notes: "" })
    const deck = makeDeck()
    const result = await run("bu slaytı yenile", deck, { activeSlideId: "slide-4", ai: { provider, config: aiConfig } })
    expect(result.updatedDeck?.slides[3]).toMatchObject({ id: "slide-4", title: "Yeni 4", bullets: ["x", "y", "z"] })
    expectOthersUntouched(deck, result.updatedDeck!, "slide-4")
    expect(result.updatedDeck?.slides).toHaveLength(10)
  })
})

describe("text boxes and user themes through chat", () => {
  const deck = makeDeck()

  it("adds one text box to the named slide and leaves every existing element alone", async () => {
    const result = await run("6. slayta bir metin kutusu ekle", deck)
    const slide = result.updatedDeck!.slides[5]
    const before = deck.slides[5]
    expect(slide.elements!.slice(0, -1)).toEqual(before.elements)
    expect(slide.elements!.at(-1)).toMatchObject({ type: "text", text: "Yeni metin" })
    expect(slide.title).toBe(before.title)
    expect(slide.bullets).toEqual(before.bullets)
    expect(result.focusSlideId).toBe("slide-6")
    expectOthersUntouched(deck, result.updatedDeck!, "slide-6")
  })

  it("uses quoted text and needs a slide to add it to", async () => {
    const result = await run("3. slayta “Kaynak: TÜİK” yazan metin kutusu ekle", deck)
    expect(result.updatedDeck!.slides[2].elements!.at(-1)).toMatchObject({ text: "Kaynak: TÜİK" })
    expect((await run("bir metin kutusu ekle", deck)).updatedDeck).toBeNull()
  })

  it.each([
    "6. slayta metin kutusu ekleme", "hayır", "vazgeçtim", "istemiyorum", "metin kutusu eklemeyi istemiyorum",
    "3. slayttaki metin kutusunu sil",
  ])("changes nothing for %s", async (text) => {
    expect((await run(text, deck, { activeSlideId: "slide-3" })).updatedDeck).toBeNull()
  })

  it("routes the acceptance phrases to a single slide", () => {
    const kind = (text: string) => classifyCommand(text, deck, { activeSlideId: "slide-4" })
    expect(kind("3. slaydın başlığını değiştir")).toMatchObject({ type: "update_slide_title", slideId: "slide-3" })
    expect(kind("5. slaydın metnini daha kısa yap")).toMatchObject({ type: "update_slide_content", slideId: "slide-5" })
    expect(kind("2. slaydın görselini yenile")).toMatchObject({ type: "regenerate_slide_image", slideId: "slide-2" })
    expect(kind("Bu slayt için daha modern bir görsel oluştur")).toMatchObject({ type: "regenerate_slide_image", slideId: "slide-4" })
    expect(kind("4. slayttaki görseli kaldır")).toMatchObject({ type: "remove_slide_image", slideId: "slide-4" })
    expect(kind("6. slayta bir metin kutusu ekle")).toMatchObject({ type: "add_text_box", slideId: "slide-6" })
  })

  it("drops a user theme when a built-in theme is asked for", async () => {
    const custom = { ...DEFAULT_CUSTOM_THEME, id: "123e4567-e89b-42d3-a456-426614174009" }
    const result = await run("temayı modern yap", { ...deck, customTheme: custom })
    expect(result.updatedDeck).toMatchObject({ themeName: "Modern" })
    expect(result.updatedDeck!.customTheme).toBeUndefined()
  })
})

describe("picture requests in everyday words", () => {
  const classify = (text: string) => classifyCommand(text, makeDeck(), { activeSlideId: "slide-4" })

  it.each([
    ["3. slaydın görselini yenile", "slide-3"],
    ["Bu görseli daha profesyonel yap", "slide-4"],
    ["Bu görseli daha açık renkli yap", "slide-4"],
  ])("asks for a new picture for %s", (text, slideId) => {
    expect(classify(text)).toMatchObject({ type: "regenerate_slide_image", slideId })
  })

  it("removes the picture of the open slide", () => {
    expect(classify("Bu slayttaki görseli kaldır")).toMatchObject({ type: "remove_slide_image", slideId: "slide-4" })
  })

  it("does not generate a picture for a size request", () => {
    expect(classify("Bu görseli daha büyük yap")).toMatchObject({ type: "none", reason: "unsupported" })
  })
})
