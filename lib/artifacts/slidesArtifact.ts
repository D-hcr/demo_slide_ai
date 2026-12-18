import type { ArtifactMeta, DeckMeta, Slide, SlideDeck, SlidesArtifact } from "@/types/slide"
import {
  deckMetaSchema,
  presentationElementSchema,
  slideLayoutSchema,
  slideTypeSchema,
  themeNameSchema,
} from "@/server/validation/schemas"
import { LIMITS } from "@/server/validation/limits"
import { canonicalizeDeck, canonicalizeSlide } from "@/lib/presentation/canonical"

type LegacyDocument = {
  id: string
  title: string
  themeName: string | null
  content: unknown
  version?: number | null
  updatedAt?: unknown
}

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as UnknownRecord
    : null
}

function normalizeMeta(input: unknown): DeckMeta | undefined {
  const record = asRecord(input)
  if (!record) return undefined
  const candidate = {
    ...(typeof record.topic === "string" && record.topic.trim() ? { topic: record.topic.trim() } : {}),
    ...(typeof record.audience === "string" && record.audience.trim() ? { audience: record.audience.trim() } : {}),
    ...(typeof record.tone === "string" && record.tone.trim() ? { tone: record.tone.trim() } : {}),
  }
  const parsed = deckMetaSchema.safeParse(candidate)
  return parsed.success && Object.keys(parsed.data).length ? parsed.data : undefined
}

function normalizeTheme(input: unknown): SlideDeck["themeName"] {
  const parsed = themeNameSchema.safeParse(input)
  return parsed.success ? parsed.data : "Default"
}

export function isArtifactEnvelope(content: unknown): content is { artifact: unknown } {
  const record = asRecord(content)
  return record !== null && asRecord(record.artifact) !== null
}

export function normalizeSlidesArray(input: unknown): { slides: Slide[]; changed: boolean } {
  const values = Array.isArray(input) ? input : []
  let changed = !Array.isArray(input)
  const used = new Set<string>()

  const slides = values.flatMap((value, index) => {
    const record = asRecord(value)
    if (!record) {
      changed = true
      return []
    }

    const rawId = record.id
    let id: string
    if (typeof rawId === "number" && Number.isFinite(rawId)) {
      id = String(rawId)
      changed = true
    } else if (typeof rawId === "string" && rawId.trim()) {
      id = rawId.trim()
    } else {
      id = `legacy-slide-${index + 1}`
      changed = true
    }
    if (used.has(id)) {
      const duplicateBase = `${id}-duplicate-${index + 1}`
      id = duplicateBase
      let suffix = 2
      while (used.has(id)) {
        id = `${duplicateBase}-${suffix}`
        suffix += 1
      }
      changed = true
    }
    used.add(id)

    const title = typeof record.title === "string"
      ? record.title
      : record.title === undefined || record.title === null
        ? "Başlıksız"
        : String(record.title)
    const bullets = Array.isArray(record.bullets)
      ? record.bullets.map((bullet) => String(bullet ?? "")).filter((bullet) => bullet.trim())
      : []
    const imagePrompt = typeof record.imagePrompt === "string"
      ? record.imagePrompt
      : record.imagePrompt === undefined || record.imagePrompt === null
        ? ""
        : String(record.imagePrompt)
    const parsedLayout = slideLayoutSchema.safeParse(record.layout)
    const layout: Slide["layout"] = parsedLayout.success ? parsedLayout.data : undefined
    const parsedType = slideTypeSchema.safeParse(record.type)
    const elements = Array.isArray(record.elements)
      ? record.elements.flatMap((element) => {
          const parsed = presentationElementSchema.safeParse(element)
          return parsed.success ? [parsed.data] : []
        })
      : undefined
    const style = asRecord(record.style)
    const safeStyle = style ? {
      ...(typeof style.background === "string" ? { background: style.background } : {}),
      ...(typeof style.accent === "string" ? { accent: style.accent } : {}),
    } : undefined

    return [canonicalizeSlide({
      id,
      ...(parsedType.success ? { type: parsedType.data } : {}),
      title,
      ...(typeof record.subtitle === "string" && record.subtitle.trim() ? { subtitle: record.subtitle.trim() } : {}),
      bullets,
      imagePrompt,
      ...(typeof record.imageUrl === "string" ? { imageUrl: record.imageUrl } : {}),
      ...(layout ? { layout } : {}),
      ...(elements?.length ? { elements } : {}),
      ...(typeof record.speakerNotes === "string" ? { speakerNotes: record.speakerNotes } : {}),
      ...(typeof record.visualBrief === "string" ? { visualBrief: record.visualBrief } : {}),
      ...(asRecord(record.background) ? { background: record.background as Slide["background"] } : {}),
      ...(safeStyle ? { style: safeStyle } : {}),
      ...(typeof record.notes === "string" ? { notes: record.notes } : {}),
    })]
  })

  return { slides, changed }
}

export type SlidesState = {
  deck: SlideDeck
  past: SlideDeck[]
  future: SlideDeck[]
}

function normalizeSnapshot(input: unknown, fallback: Omit<SlideDeck, "slides">): SlideDeck | null {
  const record = asRecord(input)
  if (!record) return null
  const normalized = normalizeSlidesArray(record.slides)
  return canonicalizeDeck({
    id: fallback.id,
    title: typeof record.title === "string" && record.title.trim() ? record.title : fallback.title,
    ...(typeof record.subtitle === "string" && record.subtitle.trim() ? { subtitle: record.subtitle.trim() } : {}),
    ...(typeof record.language === "string" && record.language.trim() ? { language: record.language.trim() } : {}),
    ...(typeof record.audience === "string" && record.audience.trim() ? { audience: record.audience.trim() } : {}),
    ...(typeof record.tone === "string" && record.tone.trim() ? { tone: record.tone.trim() } : {}),
    aspectRatio: "16:9",
    slides: normalized.slides,
    themeName: normalizeTheme(record.themeName ?? fallback.themeName),
    meta: normalizeMeta(record.meta) ?? fallback.meta,
  })
}

export function extractSlidesStateFromDoc(doc: LegacyDocument): {
  state: SlidesState
  artifact: SlidesArtifact | null
  normChanged: boolean
} {
  if (isArtifactEnvelope(doc.content)) {
    const envelope = asRecord(doc.content)
    const artifactRecord = asRecord(envelope?.artifact)
    const stateRecord = asRecord(artifactRecord?.state)
    const deckRecord = asRecord(stateRecord?.deck)
    const normalized = normalizeSlidesArray(deckRecord?.slides)
    const deck: SlideDeck = canonicalizeDeck({
      id: doc.id,
      title: typeof deckRecord?.title === "string" && deckRecord.title.trim()
        ? deckRecord.title
        : doc.title,
      slides: normalized.slides,
      themeName: normalizeTheme(deckRecord?.themeName ?? doc.themeName),
      meta: normalizeMeta(deckRecord?.meta),
      ...(typeof deckRecord?.subtitle === "string" ? { subtitle: deckRecord.subtitle } : {}),
      ...(typeof deckRecord?.language === "string" ? { language: deckRecord.language } : {}),
      ...(typeof deckRecord?.audience === "string" ? { audience: deckRecord.audience } : {}),
      ...(typeof deckRecord?.tone === "string" ? { tone: deckRecord.tone } : {}),
      aspectRatio: "16:9",
    })
    const fallback = { id: deck.id, title: deck.title, themeName: deck.themeName, meta: deck.meta }
    const pastSource = Array.isArray(stateRecord?.past)
      ? stateRecord.past
      : Array.isArray(stateRecord?.history)
        ? stateRecord.history
        : []
    const futureSource = Array.isArray(stateRecord?.future) ? stateRecord.future : []
    const past = pastSource.map((entry) => normalizeSnapshot(entry, fallback)).filter((entry): entry is SlideDeck => entry !== null)
    const future = futureSource.map((entry) => normalizeSnapshot(entry, fallback)).filter((entry): entry is SlideDeck => entry !== null)
    const artifact: SlidesArtifact = {
      id: doc.id,
      type: "slides",
      title: deck.title,
      version: typeof artifactRecord?.version === "number" && artifactRecord.version > 0
        ? Math.floor(artifactRecord.version)
        : 1,
      state: { deck, past, future },
      meta: { status: "ready" },
      ...(typeof artifactRecord?.createdAt === "string" ? { createdAt: artifactRecord.createdAt } : {}),
      ...(typeof artifactRecord?.updatedAt === "string" ? { updatedAt: artifactRecord.updatedAt } : {}),
    }

    return {
      state: { deck, past: past.slice(0, LIMITS.snapshotCount), future: future.slice(0, LIMITS.snapshotCount) },
      artifact,
      normChanged: normalized.changed,
    }
  }

  const normalized = normalizeSlidesArray(doc.content)
  const deck: SlideDeck = canonicalizeDeck({
    id: doc.id,
    title: doc.title,
    slides: normalized.slides,
    themeName: normalizeTheme(doc.themeName),
    language: "tr",
    aspectRatio: "16:9",
  })
  return {
    state: { deck, past: [], future: [] },
    artifact: null,
    normChanged: normalized.changed,
  }
}

export function buildSlidesArtifactEnvelope(args: {
  docId: string
  title: string
  themeName: SlideDeck["themeName"]
  state: SlidesState
  prevArtifact?: SlidesArtifact | null
  bumpVersion?: boolean
  lastAction?: ArtifactMeta["lastAction"]
}) {
  const now = new Date().toISOString()
  const previousVersion = typeof args.prevArtifact?.version === "number" ? args.prevArtifact.version : 1
  const artifact: SlidesArtifact = {
    id: args.prevArtifact?.id ?? args.docId,
    type: "slides",
    title: args.title,
    version: args.bumpVersion ? previousVersion + 1 : previousVersion,
    meta: {
      status: "ready",
      lastAction: args.lastAction ?? "update",
      error: null,
    },
    state: {
      deck: canonicalizeDeck({
        ...args.state.deck,
        id: args.docId,
        title: args.title,
        themeName: args.themeName,
        meta: normalizeMeta(args.state.deck.meta),
      }),
      past: args.state.past,
      future: args.state.future,
    },
    updatedAt: now,
  }
  return { artifact }
}

export function pushSnapshot(state: SlidesState, snapshot: SlideDeck) {
  const past = [snapshot, ...state.past].slice(0, LIMITS.snapshotCount)
  return { ...state, past, future: [] }
}

export function undoState(state: SlidesState) {
  if (!state.past.length) return state
  const [previous, ...past] = state.past
  const future = [state.deck, ...state.future].slice(0, LIMITS.snapshotCount)
  return { deck: previous, past, future }
}

export function redoState(state: SlidesState) {
  if (!state.future.length) return state
  const [next, ...future] = state.future
  const past = [state.deck, ...state.past].slice(0, LIMITS.snapshotCount)
  return { deck: next, past, future }
}
