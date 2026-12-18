import type { PresentationElement, SlideDeck } from "@/types/slide"

export type EditorHistory = {
  deck: SlideDeck
  past: SlideDeck[]
  future: SlideDeck[]
}

export function updateElement(deck: SlideDeck, slideId: string, updated: PresentationElement): SlideDeck {
  return {
    ...deck,
    slides: deck.slides.map((slide) => slide.id === slideId
      ? { ...slide, elements: (slide.elements ?? []).map((element) => element.id === updated.id ? updated : element) }
      : slide),
  }
}

export function pushEditorState(history: EditorHistory, deck: SlideDeck): EditorHistory {
  return { deck, past: [history.deck, ...history.past].slice(0, 20), future: [] }
}

export function undoEditorState(history: EditorHistory): EditorHistory {
  const [previous, ...past] = history.past
  if (!previous) return history
  return { deck: previous, past, future: [history.deck, ...history.future].slice(0, 20) }
}

export function redoEditorState(history: EditorHistory): EditorHistory {
  const [next, ...future] = history.future
  if (!next) return history
  return { deck: next, past: [history.deck, ...history.past].slice(0, 20), future }
}
