/** Cuts text units into pieces of roughly 500–800 tokens without mixing pages or slides. */
import { KNOWLEDGE_LIMITS } from "./limits"
import type { TextUnit } from "./extract"

export type Chunk = {
  content: string
  tokenCount: number
  pageNumber?: number
  slideNumber?: number
  heading?: string
}

/** A provider-neutral estimate; Turkish text runs a little under four characters a token. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4)

const meaningful = (text: string) => {
  const letters = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0
  return letters >= 12 && letters / text.length >= 0.3
}

/** Splits at paragraph, then sentence, then word boundaries. */
function pieces(text: string, limit: number): string[] {
  if (text.length <= limit) return [text]
  const window = text.slice(0, limit)
  const cut = [window.lastIndexOf("\n"), Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! ")) + 1, window.lastIndexOf(" ")]
    .find((position) => position > limit * 0.5) ?? limit
  return [text.slice(0, cut).trim(), ...pieces(text.slice(cut).trim(), limit)]
}

function tail(text: string, characters: number) {
  if (text.length <= characters) return text
  const end = text.slice(-characters)
  return end.slice(end.indexOf(" ") + 1)
}

export function chunkUnits(units: TextUnit[]): Chunk[] {
  const target = KNOWLEDGE_LIMITS.chunkTargetTokens * 4
  const overlap = KNOWLEDGE_LIMITS.chunkOverlapTokens * 4

  // Neighbouring units from the same place belong together.
  const blocks: TextUnit[] = []
  for (const unit of units) {
    const previous = blocks[blocks.length - 1]
    if (previous && previous.pageNumber === unit.pageNumber && previous.slideNumber === unit.slideNumber && previous.heading === unit.heading) {
      previous.text += `\n${unit.text}`
    } else {
      blocks.push({ ...unit })
    }
  }

  const chunks: Chunk[] = []
  for (const block of blocks) {
    const text = block.text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()
    let previous = ""
    for (const piece of pieces(text, target)) {
      if (!meaningful(piece)) continue
      // A little of the previous piece keeps a sentence that straddles the cut.
      const content = previous ? `${tail(previous, overlap)}\n${piece}` : piece
      previous = piece
      chunks.push({
        content,
        tokenCount: estimateTokens(content),
        ...(block.pageNumber ? { pageNumber: block.pageNumber } : {}),
        ...(block.slideNumber ? { slideNumber: block.slideNumber } : {}),
        ...(block.heading ? { heading: block.heading } : {}),
      })
    }
  }
  return chunks
}
