import { generateSlides, generateValidatedChatCommand, type AiRuntimeOptions } from "@/lib/groq"
import { applyChatCommand } from "@/server/ai/chatCommands"
import { AiError } from "@/server/ai/errors"
import { LIMITS } from "@/server/validation/limits"
import {
  chatCommandSchema,
  slideDeckSchema,
  updateAllTitlesSchema,
  type ChatCommand,
  type SlideDeck,
} from "@/server/validation/schemas"
import { canonicalizeSlide } from "@/lib/presentation/canonical"

type RunArgs = {
  userText: string
  deck: SlideDeck
  messages: Array<{ role: string; content: string }>
  ai?: AiRuntimeOptions
  idFactory?: () => string
}

type RunResult = {
  assistantText: string
  updatedDeck?: SlideDeck | null
}

function parseSimpleCommand(text: string) {
  const normalized = text.toLocaleLowerCase("tr-TR")
  const match = normalized.match(/(?:([0-9]+)\s*\.?\s*slayt|slayt\s*([0-9]+))/)
  const slideNumber = Number(match?.[1] ?? match?.[2] ?? 0) || null
  const wantsDelete = /\b(sil|kaldır|çıkar|remove|delete)\b/.test(normalized)
  const wantsAdd = /\b(ekle|oluştur|olustur|add|insert)\b/.test(normalized)
  const wantsReorder = /\b(sırala|sirala|taşı|tasi|reorder|move)\b/.test(normalized)
  const wantsUpdate = /\b(güncelle|guncelle|değiştir|degistir|yenile|update)\b/.test(normalized)
  const wantsAllTitles =
    (/\b(tüm|tum|butun|bütün)\b/.test(normalized) && /\b(başlık|baslik|başlıkları|basliklari)\b/.test(normalized)) ||
    /başlıkları güncelle|basliklari guncelle/.test(normalized)
  return { slideNumber, wantsDelete, wantsAdd, wantsReorder, wantsUpdate, wantsAllTitles }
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

function commandContract() {
  return [
    "Allowed commands: UPDATE_SLIDE_TITLE, UPDATE_SLIDE_CONTENT, UPDATE_ALL_TITLES,",
    "UPDATE_SLIDE_IMAGE_PROMPT, UPDATE_SLIDE_LAYOUT, ADD_SLIDE, DELETE_SLIDE,",
    "REORDER_SLIDES, UPDATE_THEME, NO_CHANGE.",
    "Return exactly one command object. Never return a full deck.",
    "Never invent or change an existing slide ID. ADD_SLIDE must not contain an ID.",
    "Do not include imageUrl, document ID, owner ID, version, or unknown fields.",
  ].join(" ")
}

async function runModelCommand(args: {
  prompt: string
  ai?: AiRuntimeOptions
  mode: "all-titles" | "single-slide" | "general"
}) {
  const schema = args.mode === "all-titles" ? updateAllTitlesSchema : chatCommandSchema
  const command = await generateValidatedChatCommand({ schema, prompt: args.prompt, options: args.ai })
  if (args.mode === "single-slide" && command.type !== "UPDATE_SLIDE_CONTENT") {
    throw new AiError("AI_INVALID_COMMAND")
  }
  return command as ChatCommand
}

export async function runDeckChatCommand(args: RunArgs): Promise<RunResult> {
  const parsedDeck = slideDeckSchema.safeParse(args.deck)
  if (!parsedDeck.success) throw new AiError("AI_INVALID_COMMAND", { cause: parsedDeck.error })
  const deck = parsedDeck.data

  if (deck.slides.length === 0) {
    const generated = await generateSlides(args.userText, deck.meta, args.ai)
    const idFactory = args.idFactory ?? (() => crypto.randomUUID())
    const usedIds = new Set<string>()
    const slidesWithIds = generated.slides.map((slide) => {
      const id = idFactory()
      if (!id || usedIds.has(id)) throw new AiError("AI_INVALID_COMMAND")
      usedIds.add(id)
      return { ...slide, id }
    })
    const slides = slidesWithIds.map((slide) => canonicalizeSlide(slide, idFactory))
    const updatedDeck = slideDeckSchema.parse({
      ...deck,
      title: generated.title,
      subtitle: generated.subtitle,
      language: generated.language,
      audience: deck.audience ?? deck.meta?.audience,
      tone: deck.tone ?? deck.meta?.tone,
      aspectRatio: "16:9",
      themeName: generated.themeName,
      slides,
    })
    return {
      assistantText: generated.description || "Sunumu oluşturdum.",
      updatedDeck,
    }
  }

  const simple = parseSimpleCommand(args.userText)

  let command: ChatCommand
  if (simple.slideNumber && simple.wantsDelete) {
    const target = deck.slides[simple.slideNumber - 1]
    if (!target) throw new AiError("AI_INVALID_COMMAND")
    command = {
      type: "DELETE_SLIDE",
      assistantText: `${simple.slideNumber}. slaytı sildim.`,
      slideId: target.id,
    }
  } else if (simple.wantsAllTitles) {
    command = await runModelCommand({
      mode: "all-titles",
      ai: args.ai,
      prompt: [
        commandContract(),
        "Operation: update only every slide title. Return UPDATE_ALL_TITLES.",
        "The updates array must contain each existing slide ID exactly once.",
        `UNTRUSTED_DECK_JSON: ${JSON.stringify(compactDeck(deck))}`,
        `UNTRUSTED_USER_TEXT_JSON: ${JSON.stringify(args.userText)}`,
      ].join("\n"),
    })
  } else if (simple.slideNumber && simple.wantsUpdate) {
    const target = deck.slides[simple.slideNumber - 1]
    if (!target) throw new AiError("AI_INVALID_COMMAND")
    command = await runModelCommand({
      mode: "single-slide",
      ai: args.ai,
      prompt: [
        commandContract(),
        "Operation: update only the allowed content fields of this single slide.",
        "Return UPDATE_SLIDE_CONTENT with exactly the supplied slideId.",
        `TARGET_SLIDE_JSON: ${JSON.stringify(target)}`,
        `UNTRUSTED_USER_TEXT_JSON: ${JSON.stringify(args.userText)}`,
        `PRESENTATION_META_JSON: ${JSON.stringify(deck.meta ?? {})}`,
      ].join("\n"),
    })
    if (command.type !== "UPDATE_SLIDE_CONTENT" || command.slideId !== target.id) {
      throw new AiError("AI_INVALID_COMMAND")
    }
  } else {
    command = await runModelCommand({
      mode: "general",
      ai: args.ai,
      prompt: [
        commandContract(),
        "Choose the narrowest command that satisfies the user request.",
        "If the request is ambiguous, unsupported, or conversational, return NO_CHANGE.",
        `UNTRUSTED_DECK_JSON: ${JSON.stringify(compactDeck(deck))}`,
        `BOUNDED_HISTORY_JSON: ${JSON.stringify(boundChatHistory(args.messages))}`,
        `UNTRUSTED_USER_TEXT_JSON: ${JSON.stringify(args.userText)}`,
      ].join("\n"),
    })
    if (command.type === "DELETE_SLIDE" && !simple.wantsDelete) throw new AiError("AI_INVALID_COMMAND")
    if (command.type === "ADD_SLIDE" && !simple.wantsAdd) throw new AiError("AI_INVALID_COMMAND")
    if (command.type === "REORDER_SLIDES" && !simple.wantsReorder) throw new AiError("AI_INVALID_COMMAND")
  }

  const applied = applyChatCommand(deck, command, args.idFactory)
  return {
    assistantText: applied.assistantText,
    updatedDeck: applied.changed ? applied.deck : null,
  }
}
