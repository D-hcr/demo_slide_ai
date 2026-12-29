import type { ArtifactMeta, DeckMeta, Slide, SlideDeck, SlidesArtifact } from "@/types/slide"
import {
  deckMetaSchema,
  presentationElementSchema,
  slideLayoutSchema,
  slideSourceSchema,
  slideTypeSchema,
  themeNameSchema,
} from "@/server/validation/schemas"
import { LIMITS } from "@/server/validation/limits"
import { customThemeSchema } from "@/server/validation/schemas"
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
  // Every field the meta schema knows, so creation choices survive a reload.
  const candidate = Object.fromEntries(Object.keys(deckMetaSchema.shape).flatMap((key) => {
    const value = record[key]
    return typeof value === "string" && value.trim() ? [[key, value.trim()]] : []
  }))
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
    const sources = Array.isArray(record.sources)
      ? record.sources.flatMap((source) => {
          const parsed = slideSourceSchema.safeParse(source)
          return parsed.success ? [parsed.data] : []
        }).slice(0, 8)
      : []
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
      ...(record.contentSource === "ai" || record.contentSource === "plan-fallback" ? { contentSource: record.contentSource } : {}),
      ...(sources.length ? { sources } : {}),
    })]
  })

  return { slides, changed }
}

export type TrashEntry = {
  slide: Slide
  /** Zero-based position the slide had when it was deleted. */
  index: number
  deletedAt: string
}

export type SlidesState = {
  deck: SlideDeck
  past: SlideDeck[]
  future: SlideDeck[]
  /** Deleted slides, newest first. An entry is "deleted" while its ID is absent from the deck. */
  trash?: TrashEntry[]
}

/** An invalid stored theme is dropped; the deck then uses its built-in theme. */
function normalizeCustomTheme(input: unknown) {
  const parsed = customThemeSchema.safeParse(input)
  return parsed.success ? { customTheme: parsed.data } : {}
}

function normalizeTrash(input: unknown): TrashEntry[] {
  if (!Array.isArray(input)) return []
  return input.flatMap((value) => {
    const record = asRecord(value)
    const slide = record ? normalizeSlidesArray([record.slide]).slides[0] : undefined
    if (!record || !slide) return []
    return [{
      slide,
      index: typeof record.index === "number" && record.index >= 0 ? Math.floor(record.index) : 0,
      deletedAt: typeof record.deletedAt === "string" ? record.deletedAt : new Date(0).toISOString(),
    }]
  }).slice(0, LIMITS.trashCount)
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
    ...normalizeCustomTheme(record.customTheme),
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
      ...normalizeCustomTheme(deckRecord?.customTheme),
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
    const trash = normalizeTrash(stateRecord?.trash)
    const artifactMeta = asRecord(artifactRecord?.meta)
    const artifact: SlidesArtifact = {
      id: doc.id,
      type: "slides",
      title: deck.title,
      version: typeof artifactRecord?.version === "number" && artifactRecord.version > 0
        ? Math.floor(artifactRecord.version)
        : 1,
      state: { deck, past, future, ...(trash.length ? { trash } : {}) },
      meta: {
        status: "ready",
        ...(typeof artifactMeta?.lastCommandId === "string" ? { lastCommandId: artifactMeta.lastCommandId } : {}),
        ...(Array.isArray(artifactMeta?.recentCommandIds)
          ? { recentCommandIds: artifactMeta.recentCommandIds.filter((value): value is string => typeof value === "string").slice(-20) }
          : {}),
      },
      ...(typeof artifactRecord?.createdAt === "string" ? { createdAt: artifactRecord.createdAt } : {}),
      ...(typeof artifactRecord?.updatedAt === "string" ? { updatedAt: artifactRecord.updatedAt } : {}),
    }

    return {
      state: {
        deck,
        past: past.slice(0, LIMITS.snapshotCount),
        future: future.slice(0, LIMITS.snapshotCount),
        ...(trash.length ? { trash } : {}),
      },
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
  commandId?: string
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
      ...(args.commandId ? {
        lastCommandId: args.commandId,
        recentCommandIds: [...new Set([...(args.prevArtifact?.meta?.recentCommandIds ?? []), args.commandId])].slice(-20),
      } : {
        ...(args.prevArtifact?.meta?.lastCommandId ? { lastCommandId: args.prevArtifact.meta.lastCommandId } : {}),
        ...(args.prevArtifact?.meta?.recentCommandIds ? { recentCommandIds: args.prevArtifact.meta.recentCommandIds.slice(-20) } : {}),
      }),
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
      ...(args.state.trash?.length ? { trash: args.state.trash } : {}),
    },
    updatedAt: now,
  }
  return { artifact }
}

export function pushSnapshot(state: SlidesState, snapshot: SlideDeck) {
  const past = [snapshot, ...state.past].slice(0, LIMITS.snapshotCount)
  const kept = new Set(state.deck.slides.map((slide) => slide.id))
  const deletedAt = new Date().toISOString()
  const removed: TrashEntry[] = snapshot.slides.flatMap((slide, index) =>
    kept.has(slide.id) ? [] : [{ slide, index, deletedAt }]
  )
  const removedIds = new Set(removed.map((entry) => entry.slide.id))
  const trash = [...removed, ...(state.trash ?? []).filter((entry) => !removedIds.has(entry.slide.id))]
    .slice(0, LIMITS.trashCount)
  return { ...state, past, future: [], ...(trash.length ? { trash } : {}) }
}

/**
 * Deleted slides that can still be brought back, newest first. The trash is
 * authoritative; undo/redo snapshots cover documents saved before it existed.
 */
export function deletedSlides(state: SlidesState): TrashEntry[] {
  const seen = new Set(state.deck.slides.map((slide) => slide.id))
  const fromSnapshots = [...state.past, ...state.future].flatMap((snapshot) =>
    snapshot.slides.map((slide, index) => ({ slide, index, deletedAt: new Date(0).toISOString() }))
  )
  return [...(state.trash ?? []), ...fromSnapshots].filter((entry) => {
    if (seen.has(entry.slide.id)) return false
    seen.add(entry.slide.id)
    return true
  })
}

export function undoState(state: SlidesState): SlidesState {
  if (!state.past.length) return state
  const [previous, ...past] = state.past
  const future = [state.deck, ...state.future].slice(0, LIMITS.snapshotCount)
  return { ...state, deck: previous, past, future }
}

export function redoState(state: SlidesState): SlidesState {
  if (!state.future.length) return state
  const [next, ...future] = state.future
  const past = [state.deck, ...state.past].slice(0, LIMITS.snapshotCount)
  return { ...state, deck: next, past, future }
}

function comparable(deck: SlideDeck) {
  return JSON.stringify(deck, (key, value) => {
    if (key === "imageUrl" || value === "" ) return undefined
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)))
    }
    return value
  })
}

function imageUrls(deck: SlideDeck) {
  return deck.slides.flatMap((slide) => [
    [slide.id, slide.imageUrl] as const,
    ...(slide.elements ?? []).filter((element) => element.type === "image")
      .map((element) => [`${slide.id}/${element.id}`, element.imageUrl] as const),
  ])
}

/**
 * True when a save only fills in freshly generated images. Such saves are not a
 * user edit and must not take an undo step or discard redo history.
 */
export function isImageHydrationOnly(previous: SlideDeck, next: SlideDeck) {
  if (comparable(previous) !== comparable(next)) return false
  const before = new Map(imageUrls(previous))
  return imageUrls(next).every(([key, url]) => !before.get(key) || before.get(key) === url)
}
