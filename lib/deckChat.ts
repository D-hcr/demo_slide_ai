import {
  composeAdditionalSlides,
  generateSlides,
  generateValidatedChatCommand,
  regenerateSlideImagePrompt,
  regenerateSlideText,
  type AiRuntimeOptions,
} from "@/lib/groq"
import { extractDeckMeta, languageName } from "@/lib/presentation/meta"
import { applyChatCommand } from "@/server/ai/chatCommands"
import { classifyCommand, isConversationalOrNegated, type CommandIntent, type TitleEdit } from "@/server/ai/commandRouter"
import { AiError } from "@/server/ai/errors"
import { LIMITS } from "@/server/validation/limits"
import {
  chatCommandSchema,
  slideDeckSchema,
  updateAllTitlesSchema,
  type ChatCommand,
  type Slide,
  type SlideDeck,
} from "@/server/validation/schemas"
import { insertionIndex, insertionMessage, insertSlides } from "@/lib/presentation/insertSlides"
import { deckUsesGeneratedImages, imagePolicy, needsGeneratedImage, withoutPendingImages } from "@/lib/presentation/imagePolicy"
import { canonicalizeSlide, setSlideTitle, synchronizeSlideElements } from "@/lib/presentation/canonical"
import { deletedSlides, type TrashEntry } from "@/lib/artifacts/slidesArtifact"
import { normalizeImagePrompt } from "@/lib/image/normalization"
import { addTextBox, changeSlideLayout, removeSlideImage, restoreSlideImageArea } from "@/lib/presentation/slideEdits"
import { deckThemeLabel } from "@/lib/theme/customTheme"

type RunArgs = {
  userText: string
  deck: SlideDeck
  messages: Array<{ role: string; content: string }>
  /** Slide currently open in the editor; needed for "bu slayt". */
  activeSlideId?: string
  history?: { past: SlideDeck[]; future: SlideDeck[]; trash?: TrashEntry[] }
  ai?: AiRuntimeOptions
  idFactory?: () => string
}

type RunResult = {
  assistantText: string
  updatedDeck?: SlideDeck | null
  /** Set when the caller must move the undo/redo stacks instead of pushing a snapshot. */
  historyAction?: "undo" | "redo"
  focusSlideId?: string
  intent?: CommandIntent["type"]
}

const clip = (value: string, maximum = 110) =>
  value.length > maximum ? `${value.slice(0, maximum - 1).trimEnd()}…` : value

const quoted = (value: string) => value ? `“${clip(value)}”` : "—"

function report(args: { action: string; target: string; before: string; after: string; count: number }) {
  return [
    `${args.action}.`,
    `Hedef: ${args.target}`,
    `Önceki: ${args.before}`,
    `Yeni: ${args.after}`,
    `Slayt sayısı: ${args.count}`,
  ].join("\n")
}

const unchanged = (assistantText: string): RunResult => ({ assistantText, updatedDeck: null })

function positionOf(deck: SlideDeck, slideId: string) {
  return deck.slides.findIndex((slide) => slide.id === slideId) + 1
}

function replaceSlide(deck: SlideDeck, updated: Slide): SlideDeck {
  return { ...deck, slides: deck.slides.map((slide) => slide.id === updated.id ? updated : slide) }
}

/** Human-readable difference between two versions of a deck. */
function describeChange(action: string, before: SlideDeck, after: SlideDeck) {
  const count = after.slides.length
  const beforeIds = new Set(before.slides.map((slide) => slide.id))
  const afterIds = new Set(after.slides.map((slide) => slide.id))
  const removed = before.slides.filter((slide) => !afterIds.has(slide.id))
  const added = after.slides.filter((slide) => !beforeIds.has(slide.id))
  if (removed.length || added.length) {
    return report({
      action,
      target: "Sunum",
      before: `${before.slides.length} slayt`,
      after: [
        `${count} slayt`,
        ...(removed.length ? [`(${removed.map((slide) => quoted(slide.title)).join(", ")} çıkarıldı)`] : []),
        ...(added.length ? [`(${added.map((slide) => quoted(slide.title)).join(", ")} eklendi)`] : []),
      ].join(" "),
      count,
    })
  }
  if (deckThemeLabel(before) !== deckThemeLabel(after)) {
    return report({ action, target: "Tüm sunum (tema)", before: deckThemeLabel(before), after: deckThemeLabel(after), count })
  }
  if (before.slides.some((slide, index) => after.slides[index]?.id !== slide.id)) {
    return report({ action, target: "Slayt sırası", before: "önceki sıra", after: "yeni sıra", count })
  }
  const changed = after.slides.filter((slide, index) => JSON.stringify(slide) !== JSON.stringify(before.slides[index]))
  if (changed.length !== 1) {
    return report({ action, target: `${changed.length} slayt`, before: "önceki içerik", after: "güncel içerik", count })
  }
  const next = changed[0]
  const previous = before.slides.find((slide) => slide.id === next.id) ?? next
  const describe = (slide: Slide) => previous.title !== next.title
    ? quoted(slide.title)
    : quoted(slide.bullets.join(" · ") || slide.title)
  return report({
    action,
    target: `${positionOf(after, next.id)}. slayt`,
    before: describe(previous),
    after: describe(next),
    count,
  })
}

function commandContract() {
  return [
    "Allowed commands: UPDATE_SLIDE_TITLE, UPDATE_SLIDE_CONTENT, UPDATE_ALL_TITLES,",
    "UPDATE_SLIDE_IMAGE_PROMPT, UPDATE_SLIDE_LAYOUT, REORDER_SLIDES, UPDATE_THEME, NO_CHANGE.",
    "Return exactly one command object. Never return a full deck.",
    "Never invent or change an existing slide ID. Never add or delete slides.",
    "Do not include imageUrl, document ID, owner ID, version, or unknown fields.",
  ].join(" ")
}

async function runModelCommand(args: {
  prompt: string
  ai?: AiRuntimeOptions
  mode: "all-titles" | "general"
}) {
  const schema = args.mode === "all-titles" ? updateAllTitlesSchema : chatCommandSchema
  const command = await generateValidatedChatCommand({ schema, prompt: args.prompt, options: args.ai })
  return command as ChatCommand
}

function turkishIndexOf(haystack: string, needle: string) {
  return haystack.toLocaleLowerCase("tr-TR").indexOf(needle.toLocaleLowerCase("tr-TR"))
}

function tidyTitle(value: string) {
  return value
    .replace(/\s+/g, " ")
    .replace(/^[\s:;,|–—-]+|[\s:;,|–—-]+$/g, "")
    .trim()
}

/** Returns the new title, or null when the requested phrase is not there. */
async function editedTitle(
  deck: SlideDeck,
  target: Slide,
  edit: TitleEdit,
  args: RunArgs,
): Promise<string | null> {
  const fallback = () => {
    const candidate = deck.meta?.topic?.trim() || deck.title.trim()
    return candidate.slice(0, LIMITS.slideTitleCharacters)
  }
  if (edit.kind === "clear") return fallback()
  if (edit.kind === "set") return tidyTitle(edit.value).slice(0, LIMITS.slideTitleCharacters) || fallback()
  if (edit.kind === "remove" || edit.kind === "replace") {
    const phrase = edit.kind === "remove" ? edit.phrase : edit.from
    const start = turkishIndexOf(target.title, phrase)
    if (start < 0) return null
    const insert = edit.kind === "replace" ? edit.to : ""
    const next = tidyTitle(target.title.slice(0, start) + insert + target.title.slice(start + phrase.length))
    if (!next) return fallback()
    return (next.charAt(0).toLocaleUpperCase("tr-TR") + next.slice(1)).slice(0, LIMITS.slideTitleCharacters)
  }
  const command = await runModelCommand({
    mode: "general",
    ai: args.ai,
    prompt: [
      commandContract(),
      `Operation: write a new title for this single slide, under 60 characters, in ${languageName(deck.meta)}.`,
      "Return UPDATE_SLIDE_TITLE with exactly the supplied slideId.",
      `TARGET_SLIDE_JSON: ${JSON.stringify({ id: target.id, title: target.title, bullets: target.bullets })}`,
      `UNTRUSTED_USER_TEXT_JSON: ${JSON.stringify(args.userText)}`,
      `PRESENTATION_META_JSON: ${JSON.stringify(deck.meta ?? {})}`,
    ].join("\n"),
  })
  if (command.type !== "UPDATE_SLIDE_TITLE" || command.slideId !== target.id) {
    throw new AiError("AI_INVALID_COMMAND")
  }
  return command.title
}

async function addSlides(
  deck: SlideDeck,
  intent: Extract<CommandIntent, { type: "add_slides" }>,
  args: RunArgs,
): Promise<RunResult> {
  if (deck.slides.length + intent.count > LIMITS.slideCount) {
    return unchanged(`Slayt eklemedim: sunum en fazla ${LIMITS.slideCount} slayt olabilir, şu an ${deck.slides.length} slayt var.`)
  }
  const at = insertionIndex(intent.position, deck.slides.length)
  if (at === null) return unchanged("Slayt eklemedim: belirttiğiniz konum sunumda yok.")
  const idFactory = args.idFactory ?? (() => crypto.randomUUID())
  // A failed generation throws here, so the deck stays as it is.
  const content = (await composeAdditionalSlides({
    count: intent.count,
    topic: deck.meta?.topic?.trim() || deck.title,
    existingTitles: deck.slides.map((slide) => slide.title),
    request: args.userText,
    meta: deck.meta,
    previous: deck.slides[at - 1],
    next: deck.slides[at],
    subject: intent.topic ?? undefined,
    options: args.ai,
  })).slides
  const usedIds = new Set(deck.slides.map((slide) => slide.id))
  const textOnly = imagePolicy(args.userText).noGeneratedImages || !deckUsesGeneratedImages(deck.slides)
  let previousLayout = deck.slides[at - 1]?.layout
  const added = content.map((entry) => {
    const id = idFactory()
    if (!id || usedIds.has(id)) throw new AiError("AI_INVALID_COMMAND")
    usedIds.add(id)
    const layout = previousLayout === "text-image" ? "image-text" : "text-image"
    previousLayout = layout
    const imagePrompt = normalizeImagePrompt(entry.imagePrompt)
    const slide = canonicalizeSlide({
      id,
      type: "content",
      layout,
      title: entry.title,
      bullets: entry.bullets,
      imagePrompt,
      visualBrief: imagePrompt,
      contentSource: "ai",
    }, idFactory)
    return textOnly ? withoutPendingImages(slide) : slide
  })
  const inserted = insertSlides(deck.slides, intent.position, added)
  if (!inserted) throw new AiError("AI_INVALID_COMMAND")
  return {
    assistantText: [
      insertionMessage(intent.position, inserted.index, added.length),
      `Başlık: ${added.map((slide) => quoted(slide.title)).join(", ")}`,
    ].join("\n"),
    updatedDeck: { ...deck, slides: inserted.slides },
    focusSlideId: added[0].id,
  }
}

/** A message that is only about pictures: nothing is generated and nothing with a picture is touched. */
function keepTextOnly(deck: SlideDeck): RunResult {
  const slides = deck.slides.map((slide) => slide.elements?.some(needsGeneratedImage) ? withoutPendingImages(slide) : slide)
  const changed = slides.filter((slide, index) => slide !== deck.slides[index]).length
  if (!changed) return unchanged("Bu sunumda üretilmeyi bekleyen görsel yok; değişiklik yapmadım. Yeni görsel üretmeyeceğim.")
  return {
    assistantText: `Görseli henüz olmayan ${changed} slaytı yalnızca metin düzenine aldım. Yeni görsel üretilmeyecek.`,
    updatedDeck: { ...deck, slides },
  }
}

function restoreSlide(
  deck: SlideDeck,
  intent: Extract<CommandIntent, { type: "restore_slide" }>,
  args: RunArgs,
): RunResult {
  const entries = deletedSlides({
    deck,
    past: args.history?.past ?? [],
    future: args.history?.future ?? [],
    trash: args.history?.trash,
  })
  if (!entries.length) {
    return unchanged("Geri getiremedim: bu sunumun geçmişinde silinmiş bir slayt kaydı yok. Yeni bir slayt oluşturmadım.")
  }
  const found = entries.find((entry) => {
    if (intent.titleQuery) return turkishIndexOf(entry.slide.title, intent.titleQuery) >= 0
    return intent.ordinal === undefined || entry.index === intent.ordinal - 1
  })
  if (!found) {
    const wanted = intent.titleQuery ? `“${intent.titleQuery}” başlıklı` : `${intent.ordinal}. sıradan silinmiş`
    const available = entries.slice(0, 3).map((entry) => `${entry.index + 1}. sıradaki ${quoted(entry.slide.title)}`)
    return unchanged(`Geri getiremedim: ${wanted} bir slayt yok. Geri getirilebilenler: ${available.join(", ")}. Yeni bir slayt oluşturmadım.`)
  }
  if (deck.slides.length >= LIMITS.slideCount) {
    return unchanged(`Geri getiremedim: sunum zaten ${LIMITS.slideCount} slayt sınırında.`)
  }
  const at = Math.min(found.index, deck.slides.length)
  const slides = [...deck.slides]
  slides.splice(at, 0, found.slide)
  return {
    assistantText: report({
      action: "Silinen slayt geri getirildi",
      target: `${at + 1}. slayt`,
      before: "silinmiş",
      after: quoted(found.slide.title),
      count: slides.length,
    }),
    updatedDeck: { ...deck, slides },
    focusSlideId: found.slide.id,
  }
}

async function executeIntent(
  deck: SlideDeck,
  intent: Exclude<CommandIntent, { type: "model" }>,
  args: RunArgs,
): Promise<RunResult> {
  const idFactory = args.idFactory ?? (() => crypto.randomUUID())
  const count = deck.slides.length
  if (intent.type === "none") return unchanged(intent.message)
  if (intent.type === "add_slides") return addSlides(deck, intent, args)
  if (intent.type === "restore_slide") return restoreSlide(deck, intent, args)

  if (intent.type === "undo" || intent.type === "redo") {
    const next = (intent.type === "undo" ? args.history?.past : args.history?.future)?.[0]
    if (!next) return unchanged(intent.type === "undo" ? "Geri alınacak bir işlem yok." : "İleri alınacak bir işlem yok.")
    return {
      assistantText: describeChange(intent.type === "undo" ? "Son işlem geri alındı" : "İşlem yeniden uygulandı", deck, next),
      updatedDeck: next,
      historyAction: intent.type,
    }
  }

  if (intent.type === "set_theme") {
    if (!deck.customTheme && deck.themeName === intent.themeName) return unchanged(`Tema zaten ${intent.themeName}.`)
    const updatedDeck = { ...deck, themeName: intent.themeName, customTheme: undefined }
    return { assistantText: describeChange("Tema değiştirildi", deck, updatedDeck), updatedDeck }
  }

  // Every remaining intent names one slide; it must still exist in the canonical deck.
  const index = deck.slides.findIndex((slide) => slide.id === intent.slideId)
  if (index < 0) throw new AiError("AI_INVALID_COMMAND")
  const target = deck.slides[index]
  const label = `${index + 1}. slayt`

  if (intent.type === "update_slide_title") {
    const title = await editedTitle(deck, target, intent.edit, args)
    if (title === null) {
      return unchanged(`${index + 1}. slaydın başlığında istediğiniz ifade bulunamadı; değişiklik yapmadım. Mevcut başlık: ${quoted(target.title)}`)
    }
    if (title === target.title) return unchanged(`${index + 1}. slaydın başlığı zaten ${quoted(title)}.`)
    return {
      assistantText: report({ action: "Başlık güncellendi", target: label, before: quoted(target.title), after: quoted(title), count }),
      updatedDeck: replaceSlide(deck, setSlideTitle(target, title)),
      focusSlideId: target.id,
    }
  }

  if (intent.type === "delete_slide") {
    if (count <= 1) return unchanged("Silmedim: sunumda yalnızca bir slayt kaldı.")
    const slides = deck.slides.filter((slide) => slide.id !== target.id)
    return {
      assistantText: report({
        action: "Slayt silindi",
        target: `${label} ${quoted(target.title)}`,
        before: `${index + 1}. sırada`,
        after: `silindi — geri getirmek için “${index + 1}. slaytı geri getir” yazın`,
        count: slides.length,
      }),
      updatedDeck: { ...deck, slides },
      focusSlideId: slides[Math.min(index, slides.length - 1)].id,
    }
  }

  if (intent.type === "duplicate_slide") {
    if (count >= LIMITS.slideCount) return unchanged(`Sunum en fazla ${LIMITS.slideCount} slayt olabilir.`)
    const title = `${target.title} — Kopya`.slice(0, LIMITS.slideTitleCharacters)
    const copy = setSlideTitle(structuredClone(target), title)
    const duplicate = canonicalizeSlide({
      ...copy,
      id: idFactory(),
      elements: (copy.elements ?? []).map((element) => ({ ...element, id: idFactory() })),
    }, idFactory)
    const slides = [...deck.slides]
    slides.splice(index + 1, 0, duplicate)
    return {
      assistantText: report({ action: "Slayt çoğaltıldı", target: label, before: `${count} slayt`, after: `${index + 2}. sırada ${quoted(title)}`, count: slides.length }),
      updatedDeck: { ...deck, slides },
      focusSlideId: duplicate.id,
    }
  }

  if (intent.type === "move_slide") {
    const slides = deck.slides.filter((slide) => slide.id !== target.id)
    slides.splice(intent.toIndex, 0, target)
    return {
      assistantText: report({ action: "Slayt taşındı", target: quoted(target.title), before: `${index + 1}. sıra`, after: `${intent.toIndex + 1}. sıra`, count }),
      updatedDeck: { ...deck, slides },
      focusSlideId: target.id,
    }
  }

  if (intent.type === "set_layout") {
    if (target.layout === intent.layout) return unchanged(`${label} zaten bu düzende.`)
    const imageUrl = target.imageUrl ?? target.elements?.find((element) => element.type === "image")?.imageUrl
    const updated = changeSlideLayout({ ...target, imageUrl }, intent.layout, idFactory)
    return {
      assistantText: report({ action: "Slayt düzeni değiştirildi", target: label, before: target.layout ?? "text-image", after: intent.layout, count }),
      updatedDeck: replaceSlide(deck, updated),
      focusSlideId: target.id,
    }
  }

  if (intent.type === "update_slide_content" || intent.type === "regenerate_slide_text") {
    const patch = await regenerateSlideText(
      target,
      deck.meta,
      args.ai,
      intent.type === "update_slide_content" ? args.userText : undefined,
    )
    // A request about one part of the body must not rename the slide.
    const keepTitle = /(madde|metin|metn|yazı|\bnot|açıklama|alt başlı)/.test(args.userText.toLocaleLowerCase("tr-TR"))
    const updated = synchronizeSlideElements(target, {
      ...target,
      ...patch,
      ...(keepTitle ? { title: target.title } : {}),
      contentSource: undefined,
      sources: undefined,
    })
    return {
      assistantText: describeChange(
        intent.type === "update_slide_content" ? "Slayt içeriği güncellendi" : "Slayt metni yenilendi",
        deck,
        replaceSlide(deck, updated),
      ),
      updatedDeck: replaceSlide(deck, updated),
      focusSlideId: target.id,
    }
  }

  if (intent.type === "add_text_box") {
    const updated = addTextBox(target, idFactory(), intent.text)
    if (!updated) return unchanged(`${label} üzerinde daha fazla element için yer yok.`)
    const added = updated.elements![updated.elements!.length - 1]
    return {
      assistantText: report({
        action: "Metin kutusu eklendi",
        target: label,
        before: "yok",
        after: `${quoted(added.text ?? "")} — yazıyı değiştirmek için çift tıklayın`,
        count,
      }),
      updatedDeck: replaceSlide(deck, updated),
      focusSlideId: target.id,
    }
  }

  if (intent.type === "attach_slide_image") {
    return unchanged("Eklenecek bir görsel bulamadım. Görseli sohbete veya Inspector’daki “Görsel yükle” ile ekleyin; doküman yükleme etkin değilse önce veritabanı migration’ı uygulanmalı.")
  }

  if (intent.type === "remove_slide_image") {
    const removed = removeSlideImage(target)
    if (!removed) return unchanged(`${label} üzerinde kaldırılacak bir görsel yok.`)
    return {
      assistantText: report({
        action: "Görsel kaldırıldı",
        target: label,
        before: "görselli",
        after: "görselsiz — geri almak için “geri al” yazın",
        count,
      }),
      updatedDeck: replaceSlide(deck, removed),
      focusSlideId: target.id,
    }
  }

  if (!target.elements?.some((element) => element.type === "image")) {
    return unchanged(`${label} düzeninde görsel alanı yok; önce “${index + 1}. slaydın düzenini görsel metin yap” yazabilirsiniz.`)
  }
  const patch = await regenerateSlideImagePrompt(target, deck.meta, args.ai, args.userText)
  const restored = restoreSlideImageArea(target)
  const updated = synchronizeSlideElements(restored, { ...restored, ...patch, imageUrl: undefined })
  return {
    assistantText: report({
      action: "Slayt görseli yenileniyor",
      target: label,
      before: quoted(target.imagePrompt),
      after: quoted(updated.imagePrompt),
      count,
    }),
    updatedDeck: replaceSlide(deck, updated),
    focusSlideId: target.id,
  }
}

function compactDeck(deck: SlideDeck) {
  return {
    id: deck.id,
    title: deck.title,
    themeName: deck.themeName,
    meta: deck.meta,
    slides: deck.slides.map((slide) => ({
      id: slide.id,
      title: slide.title,
      bullets: slide.bullets,
      imagePrompt: slide.imagePrompt,
      layout: slide.layout,
      notes: slide.notes,
    })),
  }
}

export function boundChatHistory(messages: Array<{ role: string; content: string }>) {
  const accepted: Array<{ role: "user" | "assistant"; content: string }> = []
  let characters = 0
  for (const message of messages.slice(-LIMITS.chatHistoryCount).reverse()) {
    if (message.role !== "user" && message.role !== "assistant") continue
    if (typeof message.content !== "string") continue
    if (message.content.length > LIMITS.chatMessageCharacters) continue
    if (characters + message.content.length > LIMITS.chatHistoryCharacters) break
    accepted.push({ role: message.role, content: message.content })
    characters += message.content.length
  }
  return accepted.reverse()
}

export async function runDeckChatCommand(args: RunArgs): Promise<RunResult> {
  const parsedDeck = slideDeckSchema.safeParse(args.deck)
  if (!parsedDeck.success) throw new AiError("AI_INVALID_COMMAND", { cause: parsedDeck.error })
  const deck = parsedDeck.data
  const policy = imagePolicy(args.userText)
  // What is left to do once the wishes about pictures are set aside.
  const command = policy.noGeneratedImages ? policy.rest : args.userText
  if (policy.noGeneratedImages && !command) {
    // Reaching here with this wish means there is no file to take pictures from.
    if (policy.documentImages) {
      return { ...unchanged("Görsel alabileceğim bir doküman yok. PDF veya PPTX dosyası yükleyin; sunum değişmedi."), intent: "none" }
    }
    return deck.slides.length
      ? { ...keepTextOnly(deck), intent: "none" }
      : { ...unchanged("Sunumu oluştururken görsel üretmeyeceğim; konuyu yazın."), intent: "none" }
  }

  if (deck.slides.length === 0) {
    if (isConversationalOrNegated(command)) {
      return { ...unchanged("Tamam, henüz bir sunum oluşturmadım. Hazır olduğunuzda konuyu yazın."), intent: "none" }
    }
    // What the user typed into the meta fields wins over what is read from the message.
    const meta = { ...extractDeckMeta(args.userText), ...deck.meta }
    // The topic stays out of the planner input: it would replace the whole request there.
    const generated = await generateSlides(
      args.userText,
      { ...deck.meta, ...(meta.audience ? { audience: meta.audience } : {}), ...(meta.tone ? { tone: meta.tone } : {}) },
      args.ai,
    )
    const idFactory = args.idFactory ?? (() => crypto.randomUUID())
    const usedIds = new Set<string>()
    const slidesWithIds = generated.slides.map((slide) => {
      const id = idFactory()
      if (!id || usedIds.has(id)) throw new AiError("AI_INVALID_COMMAND")
      usedIds.add(id)
      return { ...slide, id }
    })
    const slides = slidesWithIds.map((slide) => canonicalizeSlide(slide, idFactory))
      .map((slide) => policy.noGeneratedImages ? withoutPendingImages(slide) : slide)
    const updatedDeck = slideDeckSchema.parse({
      ...deck,
      title: generated.title,
      subtitle: generated.subtitle,
      language: generated.language,
      audience: deck.audience ?? meta.audience,
      tone: deck.tone ?? meta.tone,
      meta: { ...meta, topic: meta.topic ?? generated.title.slice(0, LIMITS.topicCharacters) },
      aspectRatio: "16:9",
      themeName: generated.themeName,
      slides,
    })
    return {
      assistantText: generated.description || "Sunumu oluşturdum.",
      updatedDeck,
    }
  }

  const intent = classifyCommand(command, deck, { activeSlideId: args.activeSlideId })
  if (intent.type !== "model") return { ...await executeIntent(deck, intent, args), intent: intent.type }

  const modelCommand = await runModelCommand({
    mode: intent.scope === "all-titles" ? "all-titles" : "general",
    ai: args.ai,
    prompt: intent.scope === "all-titles"
      ? [
          commandContract(),
          "Operation: update only every slide title. Return UPDATE_ALL_TITLES.",
          "The updates array must contain each existing slide ID exactly once.",
          `UNTRUSTED_DECK_JSON: ${JSON.stringify(compactDeck(deck))}`,
          `UNTRUSTED_USER_TEXT_JSON: ${JSON.stringify(args.userText)}`,
        ].join("\n")
      : [
          commandContract(),
          "Choose the narrowest command that satisfies the user request.",
          "If the request is ambiguous, unsupported, or conversational, return NO_CHANGE.",
          "Write assistantText in Turkish.",
          ...(intent.slideId ? [`Only this slide may change: ${JSON.stringify(intent.slideId)}`] : []),
          `UNTRUSTED_DECK_JSON: ${JSON.stringify(compactDeck(deck))}`,
          `BOUNDED_HISTORY_JSON: ${JSON.stringify(boundChatHistory(args.messages))}`,
          `UNTRUSTED_USER_TEXT_JSON: ${JSON.stringify(args.userText)}`,
        ].join("\n"),
  })
  // Destructive and structural commands are decided by the router, never by the model.
  if (modelCommand.type === "DELETE_SLIDE" || modelCommand.type === "ADD_SLIDE") throw new AiError("AI_INVALID_COMMAND")
  if (modelCommand.type === "REORDER_SLIDES" && intent.scope !== "reorder") throw new AiError("AI_INVALID_COMMAND")
  if (modelCommand.type === "UPDATE_ALL_TITLES" && intent.scope !== "all-titles") throw new AiError("AI_INVALID_COMMAND")
  if ("slideId" in modelCommand) {
    if (!intent.slideId) {
      return { ...unchanged("Hangi slaytta değişiklik yapayım? Lütfen numarasını yazın."), intent: "none" }
    }
    if (modelCommand.slideId !== intent.slideId) throw new AiError("AI_INVALID_COMMAND")
  }

  const applied = applyChatCommand(deck, modelCommand, args.idFactory)
  if (!applied.changed) return { ...unchanged(applied.assistantText), intent: "none" }
  return {
    assistantText: describeChange("Değişiklik uygulandı", deck, applied.deck),
    updatedDeck: applied.deck,
    ...("slideId" in modelCommand ? { focusSlideId: modelCommand.slideId } : {}),
    intent: intent.type,
  }
}
