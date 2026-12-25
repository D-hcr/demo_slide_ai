import { AiError } from "@/server/ai/errors"
import { LIMITS } from "@/server/validation/limits"
import type { ChatCommand, Slide, SlideDeck } from "@/server/validation/schemas"
import { canonicalizeSlide, setSlideTitle, synchronizeSlideElements } from "@/lib/presentation/canonical"

function invalidCommand(): never {
  throw new AiError("AI_INVALID_COMMAND")
}

function requireSlide(deck: SlideDeck, slideId: string) {
  const slide = deck.slides.find((candidate) => candidate.id === slideId)
  return slide ?? invalidCommand()
}

function assertUniqueDeckIds(deck: SlideDeck) {
  if (new Set(deck.slides.map((slide) => slide.id)).size !== deck.slides.length) invalidCommand()
}

export type AppliedChatCommand = {
  assistantText: string
  deck: SlideDeck
  changed: boolean
}

export function applyChatCommand(
  deck: SlideDeck,
  command: ChatCommand,
  idFactory: () => string = () => crypto.randomUUID()
): AppliedChatCommand {
  assertUniqueDeckIds(deck)

  if (command.type === "NO_CHANGE") {
    return { assistantText: command.assistantText, deck, changed: false }
  }

  if (command.type === "UPDATE_ALL_TITLES") {
    const currentIds = deck.slides.map((slide) => slide.id)
    const updateIds = command.updates.map((update) => update.slideId)
    if (
      updateIds.length !== currentIds.length ||
      updateIds.some((id) => !currentIds.includes(id)) ||
      currentIds.some((id) => !updateIds.includes(id))
    ) invalidCommand()
    const titles = new Map(command.updates.map((update) => [update.slideId, update.title]))
    return {
      assistantText: command.assistantText,
      deck: { ...deck, slides: deck.slides.map((slide) => setSlideTitle(slide, titles.get(slide.id) ?? slide.title)) },
      changed: true,
    }
  }

  if (command.type === "REORDER_SLIDES") {
    const currentIds = deck.slides.map((slide) => slide.id)
    if (
      command.slideIds.length !== currentIds.length ||
      command.slideIds.some((id) => !currentIds.includes(id)) ||
      currentIds.some((id) => !command.slideIds.includes(id))
    ) invalidCommand()
    const byId = new Map(deck.slides.map((slide) => [slide.id, slide]))
    return {
      assistantText: command.assistantText,
      deck: { ...deck, slides: command.slideIds.map((id) => byId.get(id) ?? invalidCommand()) },
      changed: true,
    }
  }

  if (command.type === "ADD_SLIDE") {
    if (deck.slides.length >= LIMITS.slideCount) invalidCommand()
    if (command.afterSlideId) requireSlide(deck, command.afterSlideId)
    const id = idFactory()
    if (!id || deck.slides.some((slide) => slide.id === id)) invalidCommand()
    const newSlide: Slide = canonicalizeSlide({ ...command.slide, id }, idFactory)
    const insertAt = command.afterSlideId
      ? deck.slides.findIndex((slide) => slide.id === command.afterSlideId) + 1
      : deck.slides.length
    const slides = [...deck.slides]
    slides.splice(insertAt, 0, newSlide)
    return { assistantText: command.assistantText, deck: { ...deck, slides }, changed: true }
  }

  if (command.type === "DELETE_SLIDE") {
    requireSlide(deck, command.slideId)
    if (deck.slides.length <= 1) invalidCommand()
    return {
      assistantText: command.assistantText,
      deck: { ...deck, slides: deck.slides.filter((slide) => slide.id !== command.slideId) },
      changed: true,
    }
  }

  if (command.type === "UPDATE_THEME") {
    return {
      assistantText: command.assistantText,
      deck: { ...deck, themeName: command.themeName, customTheme: undefined },
      changed: true,
    }
  }

  const target = requireSlide(deck, command.slideId)
  let updated: Slide
  if (command.type === "UPDATE_SLIDE_TITLE") {
    updated = setSlideTitle(target, command.title)
  } else if (command.type === "UPDATE_SLIDE_CONTENT") {
    updated = {
      ...target,
      ...(command.title ? { title: command.title } : {}),
      ...(command.bullets ? { bullets: command.bullets } : {}),
      ...(command.notes !== undefined ? { notes: command.notes } : {}),
      ...(command.imagePrompt !== undefined
        ? { imagePrompt: command.imagePrompt, imageUrl: undefined }
        : {}),
    }
  } else if (command.type === "UPDATE_SLIDE_IMAGE_PROMPT") {
    updated = { ...target, imagePrompt: command.imagePrompt, imageUrl: undefined }
  } else if (command.type === "UPDATE_SLIDE_LAYOUT") {
    updated = { ...target, layout: command.layout }
    if (target.elements) updated = canonicalizeSlide({ ...updated, elements: undefined }, idFactory)
  } else {
    return invalidCommand()
  }
  // Keep what the canvas renders in step with the slide fields.
  if (target.elements && (command.type === "UPDATE_SLIDE_CONTENT" || command.type === "UPDATE_SLIDE_IMAGE_PROMPT")) {
    updated = synchronizeSlideElements(target, updated)
  }

  return {
    assistantText: command.assistantText,
    deck: { ...deck, slides: deck.slides.map((slide) => slide.id === target.id ? updated : slide) },
    changed: true,
  }
}
