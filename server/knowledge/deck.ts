/**
 * Builds a whole presentation from uploaded documents: a plan from the retrieved
 * passages, deterministic checks on that plan, then slides composed in small
 * batches that only see the passages they cite. A weak slide is repaired or
 * rewritten from its own plan and passages; quality never fails the whole deck.
 */
import { z } from "zod"
import type { AiRuntimeOptions } from "@/lib/groq"
import { languageRules } from "@/lib/prompt"
import { normalizeImagePrompt } from "@/lib/image/normalization"
import { stripCitations } from "@/lib/knowledge/shared"
import { languageName } from "@/lib/presentation/meta"
import { resolveAiConfig } from "@/server/ai/config"
import { AiError } from "@/server/ai/errors"
import { currentProviderRateLimitMs } from "@/server/ai/executor"
import { logAiEvent } from "@/server/ai/logger"
import {
  isGenericFiller,
  isMeaningfulBullet,
  isRepeatedBullet,
  isSimilarTitle,
  looksEnglish,
  MAXIMUM_BULLETS,
  MINIMUM_BULLETS,
  settleSlide,
  titleMatches,
} from "@/server/ai/presentationQuality"
import { LIMITS } from "@/server/validation/limits"
import type { DeckMeta, Slide } from "@/server/validation/schemas"
import type { EmbeddingProvider } from "./embeddings"
import { citationLines, groundedCall, jsonSchema, pick, references, slideSources, sourcesBlock, withinBudget } from "./grounded"
import { KNOWLEDGE_LIMITS } from "./limits"
import { hasUnsupportedNumber, isConnected, isUngrounded, type SlideText } from "./quality"
import * as repository from "./repository"
import type { StoredChunk } from "./repository"
import { retrieve, sampleChunks } from "./retrieval"
import { contentStems } from "./search"

export const DEFAULT_SOURCE_SLIDES = 8

const BATCH_SIZE = 3
const PLANNER_PASSAGES = 14
const PLANNER_PASSAGE_CHARACTERS = 900
const COMPOSER_PASSAGE_CHARACTERS = 1_500
const COMPOSER_CONTEXT_TOKENS = 2_600

const MIDDLE_LAYOUTS = ["text-image", "image-text", "cards-grid", "process", "comparison", "timeline"] as const
type MiddleLayout = (typeof MIDDLE_LAYOUTS)[number]

// Stems of words that describe the wanted deck rather than its subject.
const REQUEST_WORD = /^(?:sunu|slayt|slid|deck|prese|olust|hazirl|uret|creat|make|buil|yap|tane|turkc|ingili|englis|anlas|detay|kisa|profes|akadem|kurum|sade|baslay|ogrenc|seviy|hedef|kitle|gorsel|ornek|rapo|dokum|dosya|belge|pdf|kayna|iceri|metin|metn|ozetl|\d+$)/

/** The words of a request that name a subject; empty for "make a deck from this file". */
export function requestSubject(request: string) {
  return request
    .split(/\s+/)
    .filter((word) => contentStems(word).some((stem) => !REQUEST_WORD.test(stem)))
    .join(" ")
}

function clip(value: string, maximum: number) {
  const trimmed = value.replace(/\s+/g, " ").trim()
  if (trimmed.length <= maximum) return trimmed
  return trimmed.slice(0, maximum + 1).replace(/\s+\S*$/, "").trim() || trimmed.slice(0, maximum)
}

/** Text the model wrote, without citation markers of its own and within its limit. */
const written = (value: string, maximum: number) => clip(stripCitations(value), maximum)

function clipped(chunks: StoredChunk[], maximum: number) {
  return chunks.map((chunk) => chunk.content.length <= maximum ? chunk : {
    ...chunk,
    content: clip(chunk.content, maximum),
    tokenCount: Math.ceil(maximum / 4),
  })
}

/** Passages about the subject first, filled up with an even spread over every file. */
async function deckPassages(scope: repository.Scope, request: string, options: PassageOptions) {
  const subject = requestSubject(request)
  const found: StoredChunk[] = subject
    ? await retrieve(scope, subject, { embeddings: options.embeddings, limit: 12, requestId: options.requestId })
    : []
  let passages = found
  if (found.length < 4 && !(options.requireMatch && subject && !found.length)) {
    const all = await repository.allChunks(scope)
    const known = new Set(found.map((chunk) => chunk.id))
    passages = [...found, ...sampleChunks(all.filter((chunk) => !known.has(chunk.id)), PLANNER_PASSAGES - found.length)]
  }
  return withinBudget(clipped(passages, PLANNER_PASSAGE_CHARACTERS), KNOWLEDGE_LIMITS.contextTokens)
}

type PassageOptions = {
  embeddings?: () => EmbeddingProvider | null
  requestId?: string
  /** Return nothing instead of a spread when the subject is in none of the files. */
  requireMatch?: boolean
}

// Lengths are cut afterwards: a long field is not a reason to reject a whole plan.
const rawSlide = z.object({
  title: z.string(),
  objective: z.string(),
  takeaway: z.string(),
  points: z.array(z.string()).max(12),
  example: z.string(),
  layout: z.string(),
  imagePrompt: z.string(),
  sources: references,
  noteSummary: z.string(),
})
const rawPlan = z.object({ title: z.string(), slides: z.array(rawSlide).max(20) })

const { object, string, list, integer } = jsonSchema
const planFormat = {
  name: "grounded_plan",
  schema: object({
    title: string,
    slides: list(object({
      title: string, objective: string, takeaway: string, points: list(string), example: string,
      layout: string, imagePrompt: string, sources: list(integer), noteSummary: string,
    })),
  }),
}

const composed = z.object({
  index: z.number().int(),
  title: z.string(),
  bullets: z.array(z.string()).max(12),
  example: z.string(),
  noteSummary: z.string(),
})
const composedBatch = z.object({ slides: z.array(composed).max(12) })
const composedFormat = {
  name: "grounded_slide_text",
  schema: object({ slides: list(object({ index: integer, title: string, bullets: list(string), example: string, noteSummary: string })) }),
}

export type PlannedSourceSlide = {
  title: string
  objective: string
  takeaway: string
  points: string[]
  example: string
  layout: string
  imagePrompt: string
  noteSummary: string
  sources: StoredChunk[]
}

/** Drops slides without a real source or with a repeated title, and weak or repeated points. */
export function checkPlan(plan: z.infer<typeof rawPlan>, passages: StoredChunk[], count: number) {
  const slides: PlannedSourceSlide[] = []
  for (const entry of plan.slides) {
    const sources = pick(passages, entry.sources)
    const title = written(entry.title, LIMITS.slideTitleCharacters)
    if (!sources.length || !title || slides.some((slide) => isSimilarTitle(slide.title, title))) continue
    const points: string[] = []
    // The cover carries no list, so its points do not count as already used.
    const seen = slides.slice(1).flatMap((slide) => slide.points)
    for (const value of entry.points) {
      const point = written(value, LIMITS.bulletCharacters)
      if (points.length < MAXIMUM_BULLETS && isMeaningfulBullet(point) && !isGenericFiller(point)
        && ![...seen, ...points].some((other) => isRepeatedBullet(point, other))) points.push(point)
    }
    slides.push({
      title,
      objective: written(entry.objective, 300),
      takeaway: written(entry.takeaway, LIMITS.slideSubtitleCharacters),
      points,
      example: written(entry.example, 300),
      layout: entry.layout,
      imagePrompt: normalizeImagePrompt(entry.imagePrompt),
      noteSummary: written(entry.noteSummary, 600),
      sources,
    })
  }
  return slides.slice(0, count)
}

export { hasUnsupportedNumber }

/** Whole sentences of the cited passages, the ones about the title first. */
function sourceSentences(sources: StoredChunk[], title: string, turkish: boolean) {
  const wanted = new Set(contentStems(title))
  return sources
    .flatMap((chunk) => stripCitations(chunk.content).split(/(?<=[.!?])\s+|\n+/))
    .map((sentence) => sentence.replace(/\s+/g, " ").replace(/^[\s•·\-–*]+/, "").trim())
    .filter((sentence) => sentence.length >= 20 && sentence.length <= 180
      && isMeaningfulBullet(sentence) && !(turkish && looksEnglish(sentence)))
    .map((sentence, order) => ({ sentence, order, score: contentStems(sentence).filter((stem) => wanted.has(stem)).length }))
    .sort((left, right) => right.score - left.score || left.order - right.order)
    .map((item) => item.sentence)
}

type Draft = { title: string; bullets: string[]; example: string; noteSummary: string; composed: boolean }

function problems(draft: Draft, planned: PlannedSourceSlide, earlier: Draft[], turkish: boolean, around: Array<SlideText | undefined>) {
  const found: string[] = []
  const { bullets, title } = draft
  if (bullets.length < MINIMUM_BULLETS || bullets.length > MAXIMUM_BULLETS) found.push("needs 3 to 5 bullets")
  if (bullets.some((bullet) => !isMeaningfulBullet(bullet) || isGenericFiller(bullet))) found.push("has empty or filler bullets")
  if (bullets.some((bullet) => earlier.some((other) => other.bullets.some((text) => isRepeatedBullet(bullet, text))))) {
    found.push("repeats an earlier slide")
  }
  if (earlier.some((other) => isSimilarTitle(other.title, title))) found.push("repeats an earlier title")
  if (bullets.some((bullet) => hasUnsupportedNumber(bullet, planned.sources))) found.push("states figures the sources do not have")
  if (bullets.some((bullet) => isUngrounded(bullet, planned.sources, turkish))) found.push("makes claims the sources do not contain")
  if (!isConnected(draft, around)) found.push("is unrelated to the slides before and after it")
  if (!titleMatches(title, [...bullets, draft.example].join(" "))) found.push("bullets are not about the title")
  if (turkish && [title, ...bullets].some(looksEnglish)) found.push("is partly English")
  return found
}

const COMPOSE_RULES = [
  "For every slide return the same index, its title, 3 to 5 bullets, one short example or explanation, and a one-sentence summary of what the sources say.",
  "Each bullet is one complete, specific statement of at most 18 words that the sources support.",
  "Never write about the slide or presentation itself, and never repeat a bullet on two slides.",
  "Keep the planned title unless the sources do not support it. Add no figure, name or date that is not in the sources.",
].join(" ")

type Progress = { fingerprint: string; expiresAt: number; title: string; plan: PlannedSourceSlide[]; drafts: Map<number, Draft> }
const PROGRESS_TTL_MS = 10 * 60 * 1_000
/** A retry after a rate limit continues from the plan and batches already paid for. */
const unfinished = new Map<string, Progress>()

export type SourceSlide = Omit<Slide, "id">

export type SourceDeck = {
  title: string
  slides: SourceSlide[]
  requested: number
  /** Every passage a slide cites. */
  sources: StoredChunk[]
}

export async function buildSourceDeck(args: {
  scope: repository.Scope
  request: string
  slideCount: number
  meta?: DeckMeta
  ai?: AiRuntimeOptions
  embeddings?: () => EmbeddingProvider | null
  onStage?: (stage: "plan" | "slides") => void
  requireMatch?: boolean
  /** The user named the number of slides, so a short plan is asked to be completed. */
  exactCount?: boolean
}): Promise<SourceDeck | null> {
  args.onStage?.("plan")
  const config = args.ai?.config ?? resolveAiConfig()
  const ai = { ...args.ai, config }
  const deadline = Date.now() + config.totalTimeoutMs * 1.5
  const count = Math.min(Math.max(args.slideCount, 2), LIMITS.generatedSlidesMaximum)
  const language = languageName(args.meta)
  const turkish = language === "Turkish"
  const passages = await deckPassages(args.scope, args.request, {
    embeddings: args.embeddings,
    requestId: ai.requestId,
    requireMatch: args.requireMatch,
  })
  if (!passages.length) return null

  const audience = [
    ...(args.meta?.audience ? [`AUDIENCE_JSON: ${JSON.stringify(args.meta.audience)}`] : []),
    ...(args.meta?.tone ? [`TONE_JSON: ${JSON.stringify(args.meta.tone)}`] : []),
  ]
  const key = `${args.scope.userId}:${args.scope.documentId}`
  const fingerprint = JSON.stringify([args.request, count, args.meta ?? {}, passages.map((chunk) => chunk.id)])
  let progress = unfinished.get(key)
  if (!progress || progress.fingerprint !== fingerprint || progress.expiresAt <= Date.now()) {
    const askPlan = (wanted: number, planned: string[]) => groundedCall({
      schema: rawPlan,
      format: planFormat,
      promptType: planned.length ? "grounded_plan_extend" : "grounded_plan",
      aiStage: "planner",
      temperature: 0.3,
      maxOutputTokens: Math.min(4_096, 900 + wanted * 300),
      chunks: passages,
      deadline,
      ai,
      prompt: [
        planned.length
          ? `The presentation below needs ${wanted} more slide(s) in ${language}, about parts of the sources it does not cover yet. Plan only those, from the sources only.`
          : `Plan a presentation of ${args.exactCount ? "exactly" : "at most"} ${count} slides in ${language} from the sources only.`,
        ...(planned.length ? [`PLANNED_TITLES_JSON (do not repeat): ${JSON.stringify(planned)}`] : ["The first slide introduces the material and the last one summarises its key takeaways."]),
        "Each slide has one main idea. For every slide give: a distinct title, its objective, one key takeaway, 3 to 5 concrete points,",
        "an example or explanation taken from the sources, a layout (text-image, image-text, comparison, process, cards-grid or timeline),",
        "imagePrompt (a short English description of an illustration without text, personal names or figures),",
        "the numbers of the sources it relies on, and noteSummary: one sentence saying what those sources say.",
        "Do not use the same sentence of a source on two slides.",
        "Plan fewer slides rather than adding anything the sources do not say. If they have nothing about the request, return an empty slides array.",
        languageRules(args.meta),
        ...audience,
        sourcesBlock(passages),
        `REQUEST_JSON: ${JSON.stringify(args.request)}`,
      ].join("\n"),
    })
    const raw = await askPlan(count, [])
    let plan = checkPlan(raw, passages, count)
    if (plan.length < 2) return null
    if (args.exactCount && plan.length < count && currentProviderRateLimitMs() === 0) {
      try {
        const extra = await askPlan(count - plan.length, plan.map((slide) => slide.title))
        // The new slides go before the closing one.
        const known = raw.slides.slice(0, -1)
        const closing = raw.slides.slice(-1)
        const extended = checkPlan({ title: raw.title, slides: [...known, ...extra.slides, ...closing] }, passages, count)
        if (extended.length > plan.length) plan = extended
      } catch (error) {
        // The shorter plan is still a presentation.
        if (!(error instanceof AiError) || error.code === "AI_PROVIDER_CONFIGURATION_ERROR") throw error
      }
    }
    progress = {
      fingerprint,
      expiresAt: Date.now() + PROGRESS_TTL_MS,
      title: written(raw.title, LIMITS.deckTitleCharacters) || plan[0].title,
      plan,
      drafts: new Map(),
    }
    unfinished.set(key, progress)
  }
  const { plan, drafts } = progress

  args.onStage?.("slides")
  const compose = async (indexes: number[], stage: "composer" | "repair", findings?: Map<number, string[]>) => {
    const cited = [...new Map(indexes.flatMap((index) => plan[index].sources).map((chunk) => [chunk.id, chunk])).values()]
    const shown = withinBudget(clipped(cited, COMPOSER_PASSAGE_CHARACTERS), COMPOSER_CONTEXT_TOKENS)
    const result = await groundedCall({
      schema: composedBatch,
      format: composedFormat,
      promptType: stage === "repair" ? "grounded_repair" : "grounded_compose",
      aiStage: stage,
      temperature: 0.3,
      maxOutputTokens: Math.min(4_096, 500 + indexes.length * 450),
      chunks: shown,
      deadline,
      ai,
      prompt: [
        `Write the text of these planned slides in ${language} from the sources only.`,
        COMPOSE_RULES,
        languageRules(args.meta),
        ...audience,
        sourcesBlock(shown),
        `PLANNED_SLIDES_JSON: ${JSON.stringify(indexes.map((index) => ({
          index,
          title: plan[index].title,
          objective: plan[index].objective,
          takeaway: plan[index].takeaway,
          points: plan[index].points,
          ...(findings ? { problemsToFix: findings.get(index) } : {}),
        })))}`,
        ...(findings ? [`OTHER_SLIDES_BULLETS_JSON (do not repeat): ${JSON.stringify([...drafts]
          .filter(([index]) => !indexes.includes(index))
          .flatMap(([, draft]) => draft.bullets)
          .slice(0, 30))}`] : []),
      ].join("\n"),
    })
    for (const entry of result.slides) {
      if (!indexes.includes(entry.index)) continue
      drafts.set(entry.index, {
        title: written(entry.title, LIMITS.slideTitleCharacters) || plan[entry.index].title,
        bullets: entry.bullets.map((bullet) => written(bullet, LIMITS.bulletCharacters)).filter(Boolean),
        example: written(entry.example, 300),
        noteSummary: written(entry.noteSummary, 600),
        composed: true,
      })
    }
  }
  /** A slide the model could not write is written from its plan instead. */
  const fromPlan = (index: number): Draft => ({
    title: plan[index].title,
    bullets: plan[index].points,
    example: plan[index].example,
    noteSummary: plan[index].noteSummary,
    composed: false,
  })
  const recoverable = (error: unknown) => error instanceof AiError
    && ["AI_RESPONSE_INVALID", "AI_OUTPUT_LIMIT_EXCEEDED", "AI_PROVIDER_TIMEOUT"].includes(error.code)

  // The cover needs no list, so it is not composed.
  const content = plan.map((_, index) => index).slice(1)
  const pending = content.filter((index) => !drafts.has(index))
  for (let start = 0; start < pending.length; start += BATCH_SIZE) {
    const batch = pending.slice(start, start + BATCH_SIZE)
    try {
      await compose(batch, "composer")
    } catch (error) {
      if (!recoverable(error)) throw error
    }
  }
  const draftOf = (index: number) => drafts.get(index) ?? fromPlan(index)

  const findings = new Map<number, string[]>()
  content.forEach((index, position) => {
    // The deck's own subject counts too, so a weak neighbour does not drag a good slide in.
    const around = [
      { title: progress.title, bullets: [plan[0].takeaway] },
      ...[content[position - 1], content[position + 1]].map((other) => other === undefined ? undefined : draftOf(other)),
    ]
    const found = problems(draftOf(index), plan[index], content.slice(0, position).map(draftOf), turkish, around)
    if (found.length) findings.set(index, found)
  })
  // Only the slides with a problem are written again, a few at a time.
  const weak = [...findings.keys()]
  for (let start = 0; start < Math.min(weak.length, BATCH_SIZE * 3) && currentProviderRateLimitMs() === 0; start += BATCH_SIZE) {
    try {
      await compose(weak.slice(start, start + BATCH_SIZE), "repair", findings)
    } catch (error) {
      // A repair only improves the deck; the plan stands in for what stays weak.
      if (!(error instanceof AiError) || error.code === "AI_PROVIDER_CONFIGURATION_ERROR") throw error
      break
    }
  }
  logAiEvent({
    level: findings.size ? "warn" : "info",
    event: "quality_check",
    stage: "response_validation",
    aiStage: "quality-check",
    model: config.models?.composer ?? config.model,
    appRequestId: ai.requestId,
    promptType: "quality_check",
    retrievedChunkCount: passages.length,
    sourceCount: new Set(passages.map((chunk) => chunk.fileId)).size,
    validationResult: findings.size ? "issues" : "valid",
    issueCount: findings.size,
  })

  const settled: Array<{ index: number; title: string; type: string; bullets: string[]; draft: Draft }> = []
  for (const index of content) {
    const planned = plan[index]
    const draft = draftOf(index)
    const closing = index === plan.length - 1 && plan.length > 2
    const usable = (bullet: string) => !hasUnsupportedNumber(bullet, planned.sources)
      && !isUngrounded(bullet, planned.sources, turkish) && !(turkish && looksEnglish(bullet))
    const slide = settleSlide(
      { index, draft, type: closing ? "summary" : "content", title: draft.title, bullets: draft.bullets.filter(usable) },
      settled,
      {
        title: planned.title,
        bullets: [
          ...planned.points,
          ...(closing ? settled.map((item) => plan[item.index].takeaway) : []),
          ...sourceSentences(planned.sources, planned.title, turkish),
        ].map((bullet) => clip(bullet, LIMITS.bulletCharacters)).filter(usable),
      },
    )
    // Too little in the sources for this slide: leave it out rather than pad it.
    if (slide.bullets.length >= MINIMUM_BULLETS && slide.bullets.every(isMeaningfulBullet)) settled.push(slide)
  }
  unfinished.delete(key)
  if (!settled.length) return null

  const notes = (planned: PlannedSourceSlide, sources: StoredChunk[], example: string, summary: string) => [
    ...(planned.objective ? [`Amaç: ${planned.objective}`] : []),
    ...(planned.takeaway ? [`Ana çıkarım: ${planned.takeaway}`] : []),
    ...(example && !hasUnsupportedNumber(example, sources) ? [`Örnek: ${example}`] : []),
    ...(summary ? [`Kaynak özeti: ${summary}`] : []),
    `Kaynaklar:\n${citationLines(sources).join("\n")}`,
  ].join("\n").slice(0, LIMITS.speakerNotesCharacters)

  const finish = (
    slide: Pick<SourceSlide, "type" | "layout" | "title" | "bullets" | "subtitle" | "contentSource">,
    planned: PlannedSourceSlide,
    example: string,
    summary: string,
  ): SourceSlide => {
    const speakerNotes = notes(planned, planned.sources, example, summary)
    return {
      ...slide,
      imagePrompt: planned.imagePrompt,
      visualBrief: planned.imagePrompt || undefined,
      sources: slideSources(planned.sources),
      speakerNotes,
      notes: speakerNotes,
    }
  }

  const cover = finish(
    { type: "title", layout: "title-cover", title: plan[0].title, subtitle: plan[0].takeaway || undefined, bullets: [], contentSource: "ai" },
    plan[0],
    "",
    plan[0].noteSummary,
  )
  let previous: string | undefined
  const body = settled.map((item, position) => {
    const planned = plan[item.index]
    const wanted = planned.layout as MiddleLayout
    const layout = item.type === "summary" ? "summary" as const
      : MIDDLE_LAYOUTS.includes(wanted) && wanted !== previous ? wanted
        : MIDDLE_LAYOUTS[position % 2] !== previous ? MIDDLE_LAYOUTS[position % 2] : MIDDLE_LAYOUTS[(position + 1) % 2]
    previous = layout
    return finish(
      {
        type: item.type === "summary" ? "summary" : "content",
        layout,
        title: item.title,
        bullets: item.bullets,
        contentSource: item.draft.composed ? "ai" : "plan-fallback",
      },
      planned,
      item.draft.example || planned.example,
      item.draft.noteSummary || planned.noteSummary,
    )
  })

  return {
    title: progress.title,
    slides: [cover, ...body],
    requested: count,
    sources: [plan[0], ...settled.map((item) => plan[item.index])].flatMap((slide) => slide.sources),
  }
}

/** What the chat says about a finished deck: what was made and from where. */
export function sourceDeckMessage(deck: SourceDeck) {
  return [
    `Dokümanlarınıza dayanarak ${deck.slides.length} slaytlık bir sunum oluşturdum.`
      + (deck.slides.length < deck.requested
        ? ` İstenen ${deck.requested} slayt yerine ${deck.slides.length} slayt hazırladım: seçilen kaynak bölümleri daha fazlasını desteklemedi.`
        : ""),
    citationLines(deck.sources).join("\n"),
  ].join("\n\n")
}
