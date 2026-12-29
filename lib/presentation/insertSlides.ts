/**
 * The only place new slides are put into a deck. Chat commands (with and without
 * documents) and the thumbnail rail all say where in the numbers shown on screen
 * (1-based); turning that into an array index happens here and nowhere else.
 */
export type InsertPosition =
  | { kind: "after" | "before" | "at"; slideNumber: number }
  | { kind: "start" | "end" }

/** Array index for a position, or null when the deck has no such place. */
export function insertionIndex(position: InsertPosition, total: number): number | null {
  if (!("slideNumber" in position)) return position.kind === "start" ? 0 : total
  const number = position.slideNumber
  const last = position.kind === "at" ? total + 1 : total
  if (!Number.isInteger(number) || number < 1 || number > last) return null
  return position.kind === "after" ? number : number - 1
}

/**
 * A new list with `added` at the position; existing slides keep their IDs and
 * order. Null, and nothing changed, when the position does not exist.
 */
export function insertSlides<T extends { id: string }>(slides: T[], position: InsertPosition, added: T[]) {
  const index = insertionIndex(position, slides.length)
  if (index === null || !added.length) return null
  const ids = new Set(slides.map((slide) => slide.id))
  if (added.some((slide) => ids.has(slide.id) || !ids.add(slide.id))) return null
  return { slides: [...slides.slice(0, index), ...added, ...slides.slice(index)], index }
}

/** Says where the slides really went: `index` is the one insertSlides returned. */
export function insertionMessage(position: InsertPosition, index: number, count: number) {
  const where = position.kind === "after" ? `${position.slideNumber}. slayttan sonra`
    : position.kind === "before" ? `${position.slideNumber}. slayttan önce`
      : position.kind === "at" ? `${position.slideNumber}. sıraya`
        : position.kind === "start" ? "Sunumun başına" : "Sunumun sonuna"
  const placed = count === 1
    ? `Yeni slayt ${index + 1}. sırada.`
    : `Yeni slaytlar ${index + 1}–${index + count}. sıralarda.`
  return `${where} ${count} yeni slayt eklendi. ${placed}`
}
