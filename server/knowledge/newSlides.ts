/**
 * Writes the slides that go into an existing deck at a given place: a subject
 * that leads from the slide before to the slide after, from passages of the
 * uploaded files only. A weak slide is asked for once more; nothing that is
 * still unsupported is returned, and nothing is padded.
 */
import { z } from "zod"
import type { AiRuntimeOptions } from "@/lib/groq"
import { languageRules } from "@/lib/prompt"
import { stripCitations } from "@/lib/knowledge/shared"
import { normalizeImagePrompt } from "@/lib/image/normalization"
import { languageName } from "@/lib/presentation/meta"
import { LIMITS } from "@/server/validation/limits"
import type { Slide, SlideDeck } from "@/server/validation/schemas"
import type { EmbeddingProvider } from "./embeddings"
import { groundedCall, jsonSchema, pick, references, sourcesBlock, withinBudget } from "./grounded"
import { KNOWLEDGE_LIMITS } from "./limits"
import { isConnected, slideProblems, usableBullets, type SlideText } from "./quality"
import * as repository from "./repository"
import type { StoredChunk } from "./repository"
import { retrieve, sampleChunks } from "./retrieval"

export type NewSlide = {
  title: string
  objective: string
  takeaway: string
  bullets: string[]
  example: string
  imagePrompt: string
  sources: StoredChunk[]
}

const written = z.object({
  title: z.string(),
  objective: z.string(),
  takeaway: z.string(),
  bullets: z.array(z.string()).max(12),
  example: z.string(),
  imagePrompt: z.string(),
  sources: references,
})
const reply = z.object({ slides: z.array(written).max(12) })

const { object, string, list, integer } = jsonSchema
const format = {
  name: "grounded_new_slides",
  schema: object({
    slides: list(object({
      title: string, objective: string, takeaway: string, bullets: list(string),
      example: string, imagePrompt: string, sources: list(integer),
    })),
  }),
}

const clip = (value: string, maximum: number) => stripCitations(value).replace(/\s+/g, " ").trim().slice(0, maximum).trim()

/** Passages about the subject, then those the neighbouring slides were written from. */
async function passagesFor(args: {
  scope: repository.Scope
  subject: string
  explicit: boolean
  neighbours: Slide[]
  embeddings?: () => EmbeddingProvider | null
  requestId?: string
}) {
  const limit = KNOWLEDGE_LIMITS.generationChunks
  const found: StoredChunk[] = await retrieve(args.scope, args.subject, { embeddings: args.embeddings, limit, requestId: args.requestId })
  // A named subject that is in none of the files gets no slide.
  if (args.explicit) return found
  const all = await repository.allChunks(args.scope)
  const cited = args.neighbours.flatMap((slide) => slide.sources ?? [])
  const near = all.filter((chunk) => cited.some((source) => source.sourceDocumentId === chunk.fileId
    && source.sourcePage === (chunk.pageNumber ?? undefined) && source.sourceSlide === (chunk.slideNumber ?? undefined)))
  const chosen = [...new Map([...found.slice(0, 5), ...near.slice(0, 4), ...found].map((chunk) => [chunk.id, chunk])).values()]
  return (chosen.length ? chosen : sampleChunks(all, limit)).slice(0, limit)
}

export async function composeNewSlides(args: {
  scope: repository.Scope
  deck: SlideDeck
  /** Array index the new slides will take, from insertionIndex. */
  index: number
  count: number
  topic: string | null
  request: string
  ai?: AiRuntimeOptions
  embeddings?: () => EmbeddingProvider | null
}): Promise<NewSlide[]> {
  const { deck, index, count, topic } = args
  const previous = deck.slides[index - 1]
  const next = deck.slides[index]
  const neighbours = [previous, next].filter((slide): slide is Slide => Boolean(slide))
  const subject = topic ?? [...neighbours.map((slide) => slide.title), deck.title].join(" ")
  const passages = withinBudget(
    await passagesFor({ scope: args.scope, subject, explicit: Boolean(topic), neighbours, embeddings: args.embeddings, requestId: args.ai?.requestId }),
    KNOWLEDGE_LIMITS.generationContextTokens,
  )
  if (!passages.length) return []

  const language = languageName(deck.meta)
  const turkish = language === "Turkish"
  const shown = (slide?: Slide) => slide ? JSON.stringify({ title: slide.title, bullets: slide.bullets.slice(0, 5) }) : "none"

  const ask = async (wanted: number, taken: NewSlide[], problems?: string[]) => {
    const result = await groundedCall({
      schema: reply,
      format,
      promptType: problems ? "grounded_new_slides_repair" : "grounded_new_slides",
      aiStage: problems ? "repair" : "composer",
      temperature: 0.3,
      maxOutputTokens: Math.min(4_000, 700 + wanted * 500),
      chunks: passages,
      ai: args.ai,
      prompt: [
        `Write ${wanted} new slide(s) in ${language} from the sources only, to be placed between PREVIOUS_SLIDE and NEXT_SLIDE.`,
        topic
          ? "The new slides are about SUBJECT_JSON."
          : "Choose the subject that leads from the previous slide to the next one, for example how the two relate to each other.",
        "Each slide has one main idea: a title that is not in DECK_PLAN_JSON, its objective, one key takeaway,",
        "3 to 5 specific bullets of at most 18 words, a short example or explanation from the sources,",
        "imagePrompt (a short English description of an illustration without text, personal names or figures) and the numbers of the sources it relies on.",
        "Do not repeat what another slide says, and add no figure, name or date that is not in the sources.",
        "If the sources cannot support such a slide, return an empty slides array.",
        languageRules(deck.meta),
        `DECK_PLAN_JSON: ${JSON.stringify([deck.title, ...deck.slides.map((slide) => slide.title), ...taken.map((slide) => slide.title)])}`,
        `PREVIOUS_SLIDE_JSON: ${shown(previous)}`,
        `NEXT_SLIDE_JSON: ${shown(next)}`,
        ...(topic ? [`SUBJECT_JSON: ${JSON.stringify(topic)}`] : []),
        ...(problems ? [`PROBLEMS_TO_FIX_JSON: ${JSON.stringify(problems)}`] : []),
        sourcesBlock(passages),
        `REQUEST_JSON: ${JSON.stringify(args.request)}`,
      ].join("\n"),
    })

    const found: string[] = []
    const accepted: NewSlide[] = []
    for (const entry of result.slides) {
      if (taken.length + accepted.length >= count) break
      const slide = {
        title: clip(entry.title, LIMITS.slideTitleCharacters),
        objective: clip(entry.objective, 300),
        takeaway: clip(entry.takeaway, 300),
        bullets: entry.bullets.map((bullet) => clip(bullet, LIMITS.bulletCharacters)).filter(Boolean),
        example: clip(entry.example, 300),
        imagePrompt: normalizeImagePrompt(entry.imagePrompt),
        sources: pick(passages, entry.sources),
      }
      const earlier: SlideText[] = [...deck.slides, ...taken, ...accepted]
      const problemsOfSlide = slide.title ? slideProblems(slide, slide.sources, earlier, turkish) : ["has no title"]
      // The deck's subject counts too: the neighbour may be a bare "Teşekkürler".
      if (!topic && !isConnected(slide, [{ title: deck.title, bullets: [] }, ...neighbours])) {
        problemsOfSlide.push("is unrelated to the slides around it")
      }
      if (problemsOfSlide.length) found.push(...problemsOfSlide)
      else accepted.push({ ...slide, bullets: usableBullets(slide.bullets, slide.sources, earlier, turkish, slide.title) })
    }
    return { accepted, problems: [...new Set(found)] }
  }

  const first = await ask(count, [])
  // Only the slides that fell short are asked for again; an empty answer stays empty.
  if (first.accepted.length >= count || !first.problems.length) return first.accepted
  const second = await ask(count - first.accepted.length, first.accepted, first.problems)
  return [...first.accepted, ...second.accepted]
}
