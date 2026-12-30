import { z } from "zod"
import { LIMITS } from "@/server/validation/limits"
import { ASSET_URL_PATTERN } from "@/lib/knowledge/shared"

const trimmedString = (minimum: number, maximum: number) =>
  z.string().trim().min(minimum).max(maximum)

export const documentIdSchema = z.string().uuid()
export const slideIdSchema = trimmedString(1, LIMITS.idCharacters)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/, "Invalid slide ID")

export const slideLayoutSchema = z.enum([
  "text-left", "image-left", "full-image",
  "title-cover", "agenda", "section-divider", "text-image", "image-text",
  "comparison", "timeline", "process", "statistics", "cards-grid",
  "quote-fact", "summary", "questions-closing",
])
export const slideTypeSchema = z.enum([
  "title", "overview", "section", "content", "comparison", "timeline",
  "process", "statistics", "cards", "quote", "summary", "questions",
])
export const themeNameSchema = z.enum([
  "Modern", "Editorial", "Education", "Corporate", "Dark", "Minimal",
  "Default", "Sunset", "Forest", "Royal",
])

const presentationTypeAliases: Record<string, z.infer<typeof slideTypeSchema>> = {
  cover: "title",
  closing: "summary",
  "section-divider": "section",
  card: "cards",
  stat: "statistics",
}

const presentationLayoutAliases: Record<string, z.infer<typeof slideLayoutSchema>> = {
  cover: "title-cover",
  "text+image": "text-image",
  "image+text": "image-text",
  divider: "section-divider",
  cards: "cards-grid",
  quote: "quote-fact",
  closing: "questions-closing",
}

function normalizePresentationSlide(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value
  const slide = value as Record<string, unknown>
  const typeAlias = typeof slide.slideType === "string"
    ? presentationTypeAliases[slide.slideType.trim().toLowerCase()]
    : undefined
  const layoutAlias = typeof slide.slideLayout === "string"
    ? presentationLayoutAliases[slide.slideLayout.trim().toLowerCase()]
    : undefined
  const type = typeof slide.type === "string"
    ? presentationTypeAliases[slide.type.trim().toLowerCase()] ?? slide.type
    : typeAlias
  const layout = typeof slide.layout === "string"
    ? presentationLayoutAliases[slide.layout.trim().toLowerCase()] ?? slide.layout
    : layoutAlias
  const normalized = { ...slide }
  delete normalized.slideType
  delete normalized.slideLayout
  if (type) normalized.type = type
  if (layout) normalized.layout = layout
  return normalized
}

function normalizePresentationAliases(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !Array.isArray((value as { slides?: unknown }).slides)) {
    return value
  }
  const record = value as { slides: unknown[] }
  return {
    ...record,
    slides: record.slides.map((entry) => {
      if (typeof entry !== "object" || entry === null) return entry
      const wrapper = entry as Record<string, unknown>
      return typeof wrapper.slide === "object" && wrapper.slide !== null
        ? { ...wrapper, slide: normalizePresentationSlide(wrapper.slide) }
        : normalizePresentationSlide(entry)
    }),
  }
}

export const deckMetaSchema = z.object({
  topic: trimmedString(1, LIMITS.topicCharacters).optional(),
  audience: trimmedString(1, LIMITS.audienceCharacters).optional(),
  tone: trimmedString(1, LIMITS.toneCharacters).optional(),
  // Choices from the "new presentation" form. Every meta value is stored as text.
  language: trimmedString(2, 40).optional(),
  slideCount: z.string().regex(/^\d{1,2}$/).optional(),
  visualStyle: trimmedString(1, LIMITS.visualStyleCharacters).optional(),
  instructions: trimmedString(1, LIMITS.instructionsCharacters).optional(),
}).strict()

export const slideContentSchema = z.object({
  title: trimmedString(1, LIMITS.slideTitleCharacters),
  bullets: z.array(trimmedString(1, LIMITS.bulletCharacters)).max(LIMITS.bulletCount),
}).strict()

export const slideImageSchema = z.object({
  imagePrompt: z.string().trim().max(LIMITS.imagePromptCharacters),
  // A web address, or an uploaded picture served only to its owner.
  imageUrl: z.union([z.string().trim().url(), z.string().regex(ASSET_URL_PATTERN)])
    .pipe(z.string().max(LIMITS.imageUrlCharacters)).optional(),
}).strict()

export const slideNotesSchema = z.string().max(LIMITS.speakerNotesCharacters)

const normalizedCoordinate = z.number().finite().min(0).max(1)
const colorValue = z.string().trim().min(1).max(100)
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/)

export const presentationElementTypeSchema = z.enum([
  "text", "image", "shape", "list", "chart", "stat", "quote",
])

const cropSchema = z.object({
  objectFit: z.enum(["cover", "contain"]).default("cover"),
  zoom: z.number().finite().min(1).max(4).default(1),
  focalX: normalizedCoordinate.default(0.5),
  focalY: normalizedCoordinate.default(0.5),
}).strict()

const borderSchema = z.object({
  color: colorValue,
  width: z.number().finite().min(0).max(20),
  style: z.enum(["solid", "dashed", "dotted"]).default("solid"),
}).strict()

/** Where a picture came from; `page`/`slide` point into the uploaded file it was taken from. */
export const imageSourceSchema = z.object({
  type: z.enum(["generated", "extracted-from-document", "user-uploaded", "fallback"]),
  sourceDocumentId: slideIdSchema.optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  slide: z.number().int().min(1).max(10_000).optional(),
}).strict()

export const presentationElementSchema = z.object({
  id: slideIdSchema,
  type: presentationElementTypeSchema,
  x: normalizedCoordinate,
  y: normalizedCoordinate,
  width: normalizedCoordinate.refine((value) => value > 0, "Width must be positive"),
  height: normalizedCoordinate.refine((value) => value > 0, "Height must be positive"),
  rotation: z.number().finite().min(-180).max(180).default(0),
  zIndex: z.number().int().min(0).max(100).default(1),
  fontFamily: z.string().trim().min(1).max(100).optional(),
  fontSize: z.number().finite().min(12).max(96).optional(),
  fontWeight: z.number().int().min(100).max(900).optional(),
  lineHeight: z.number().finite().min(0.8).max(2).optional(),
  color: colorValue.optional(),
  alignment: z.enum(["left", "center", "right"]).optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  highlightColor: hexColor.optional(),
  /** In em. */
  letterSpacing: z.number().finite().min(-0.05).max(0.2).optional(),
  listStyle: z.enum(["disc", "circle", "square", "number", "none"]).optional(),
  /** The user picked the size: it is drawn as is instead of being themed or shrunk. */
  sizeLocked: z.boolean().optional(),
  backgroundColor: colorValue.optional(),
  border: borderSchema.optional(),
  radius: z.number().finite().min(0).max(100).optional(),
  opacity: z.number().finite().min(0).max(1).default(1),
  padding: z.number().finite().min(0).max(64).optional(),
  text: z.string().max(LIMITS.elementTextCharacters).optional(),
  items: z.array(z.string().trim().min(1).max(LIMITS.bulletCharacters)).max(LIMITS.bulletCount).optional(),
  imageUrl: slideImageSchema.shape.imageUrl,
  imagePrompt: slideImageSchema.shape.imagePrompt.optional(),
  imageFallback: z.boolean().optional(),
  imageSource: imageSourceSchema.optional(),
  /** The person chose to let this picture lie over text; it is then left alone. */
  allowOverlap: z.boolean().optional(),
  crop: cropSchema.optional(),
  altText: z.string().trim().max(LIMITS.altTextCharacters).optional(),
  hidden: z.boolean().default(false),
}).strict().refine((element) => element.x + element.width <= 1.0001, {
  message: "Element exceeds the horizontal canvas boundary",
  path: ["width"],
}).refine((element) => element.y + element.height <= 1.0001, {
  message: "Element exceeds the vertical canvas boundary",
  path: ["height"],
})

const slideStyleSchema = z.object({
  background: z.string().trim().max(100).optional(),
  accent: z.string().trim().max(100).optional(),
}).strict()

/** Where the text of a slide built from uploaded files came from. */
export const slideSourceSchema = z.object({
  sourceDocumentId: slideIdSchema,
  sourceFileName: trimmedString(1, 200),
  sourcePage: z.number().int().min(1).max(10_000).optional(),
  sourceSlide: z.number().int().min(1).max(10_000).optional(),
  sourceHeading: z.string().trim().max(160).optional(),
}).strict()

export type SlideSource = z.infer<typeof slideSourceSchema>

export const slideSchema = z.object({
  id: slideIdSchema,
  type: slideTypeSchema.optional(),
  title: slideContentSchema.shape.title,
  subtitle: z.string().trim().max(LIMITS.slideSubtitleCharacters).optional(),
  bullets: slideContentSchema.shape.bullets,
  imagePrompt: slideImageSchema.shape.imagePrompt,
  imageUrl: slideImageSchema.shape.imageUrl,
  layout: slideLayoutSchema.optional(),
  elements: z.array(presentationElementSchema).max(LIMITS.elementCount)
    .refine(uniqueSlideIds, "Duplicate element IDs are not allowed").optional(),
  speakerNotes: slideNotesSchema.optional(),
  visualBrief: z.string().trim().max(LIMITS.imagePromptCharacters).optional(),
  contentSource: z.enum(["ai", "plan-fallback"]).optional(),
  background: z.object({
    color: colorValue.optional(),
    imageUrl: slideImageSchema.shape.imageUrl,
  }).strict().optional(),
  style: slideStyleSchema.optional(),
  notes: slideNotesSchema.optional(),
  sources: z.array(slideSourceSchema).max(8).optional(),
}).strict()

export const aiSlideSchema = slideSchema.omit({
  id: true,
  imageUrl: true,
  style: true,
  elements: true,
  background: true,
  sources: true,
}).strict()

export const composedSlideSchema = aiSlideSchema.extend({
  type: slideTypeSchema,
  layout: slideLayoutSchema,
  visualBrief: trimmedString(1, LIMITS.imagePromptCharacters),
  contentSource: z.enum(["ai", "plan-fallback"]).optional(),
}).strict()

function uniqueSlideIds(slides: Array<{ id: string }>) {
  return new Set(slides.map((slide) => slide.id)).size === slides.length
}

// User-made slide themes. Only hex colours, listed fonts and bounded numbers are
// accepted: these values end up in CSS inside the PDF renderer.
export const themeFontSchema = z.enum(["sans", "serif", "rounded", "office", "tech", "grotesk"])

export const customThemeSchema = z.object({
  id: documentIdSchema,
  name: trimmedString(1, 40),
  colors: z.object({
    canvas: hexColor,
    surface: hexColor,
    primaryText: hexColor,
    secondaryText: hexColor,
    accent: hexColor,
    accentSoft: hexColor,
    accent2: hexColor.optional(),
    accent3: hexColor.optional(),
    shadow: hexColor.optional(),
    highlight: hexColor.optional(),
    border: hexColor,
    card: hexColor,
    success: hexColor,
    warning: hexColor,
    danger: hexColor,
  }).strict(),
  typography: z.object({
    headingFont: themeFontSchema,
    bodyFont: themeFontSchema,
    titleSize: z.number().int().min(32).max(64),
    subtitleSize: z.number().int().min(16).max(32),
    bodySize: z.number().int().min(16).max(30),
    lineHeight: z.number().min(1.1).max(1.8),
    fontWeight: z.number().int().min(400).max(900),
    letterSpacing: z.number().min(-0.03).max(0.1),
  }).strict(),
  style: z.object({
    cardRadius: z.number().int().min(0).max(40),
    borderRadius: z.number().int().min(0).max(48),
    shadow: z.enum(["none", "soft", "strong"]),
    spacing: z.number().int().min(8).max(40),
    imageFrame: z.enum(["none", "thin", "thick"]),
    accentBar: z.enum(["none", "bar", "band", "duo", "dots", "square"]),
    divider: z.enum(["none", "line", "accent"]),
  }).strict(),
}).strict()

/** The editable part of a theme; the server owns the ID. */
export const customThemeInputSchema = customThemeSchema.omit({ id: true })

export const slideDeckSchema = z.object({
  id: documentIdSchema,
  title: trimmedString(1, LIMITS.deckTitleCharacters),
  subtitle: z.string().trim().max(LIMITS.deckTitleCharacters).optional(),
  language: trimmedString(2, 40).optional(),
  audience: trimmedString(1, LIMITS.audienceCharacters).optional(),
  tone: trimmedString(1, LIMITS.toneCharacters).optional(),
  aspectRatio: z.literal("16:9").optional(),
  slides: z.array(slideSchema).max(LIMITS.slideCount)
    .refine(uniqueSlideIds, "Duplicate slide IDs are not allowed"),
  themeName: themeNameSchema,
  /** A copy of the user's theme, so the deck keeps its look if the theme is edited or deleted. */
  customTheme: customThemeSchema.optional(),
  meta: deckMetaSchema.optional(),
}).strict()

export const generatedDeckSchema = z.object({
  title: trimmedString(1, LIMITS.deckTitleCharacters),
  subtitle: z.string().trim().max(LIMITS.deckTitleCharacters).optional(),
  language: trimmedString(2, 40).default("tr"),
  description: z.string().trim().max(1_000).optional(),
  themeName: themeNameSchema,
  slides: z.array(composedSlideSchema).min(1).max(LIMITS.slideCount),
}).strict()

export const composedSlidesBatchSchema = z.preprocess(normalizePresentationAliases, z.object({
  slides: z.array(z.object({
    index: z.number().int().min(0).max(LIMITS.slideCount - 1),
    slide: composedSlideSchema,
  }).strict()).min(1).max(3),
}).strict())

export const presentationPlanSlideSchema = z.object({
  index: z.number().int().min(0).max(LIMITS.slideCount - 1),
  purpose: trimmedString(1, 300),
  keyMessage: trimmedString(1, 300),
  density: z.enum(["light", "balanced", "detailed"]),
  type: slideTypeSchema,
  layout: slideLayoutSchema,
  visualIdea: trimmedString(1, LIMITS.imagePromptCharacters),
  /** Concrete facts for the slide; also what a fallback slide is written from. */
  points: z.array(trimmedString(1, LIMITS.bulletCharacters)).max(5).optional(),
}).strict()

const presentationPlanObjectSchema = (minimum: number, maximum: number) => z.object({
  objective: trimmedString(1, 500),
  audienceLevel: trimmedString(1, 200),
  narrative: trimmedString(1, 1_000),
  sections: z.array(trimmedString(1, 200)).min(2).max(8),
  slides: z.array(presentationPlanSlideSchema).min(minimum).max(maximum),
}).strict().transform((plan) => {
  const oneBased = plan.slides.every((slide, index) => slide.index === index + 1)
  return oneBased
    ? { ...plan, slides: plan.slides.map((slide, index) => ({ ...slide, index })) }
    : plan
}).refine((plan) => plan.slides.every((slide, index) => slide.index === index), {
  message: "Plan slide indexes must be sequential",
  path: ["slides"],
})

/** Without an explicit count a plan keeps the default range of 8–10 slides. */
export function presentationPlanSchemaFor(slideCount?: number) {
  return z.preprocess(normalizePresentationAliases, presentationPlanObjectSchema(slideCount ?? 8, slideCount ?? 10))
}

export const presentationPlanSchema = presentationPlanSchemaFor()

export const repairedSlidesSchema = z.object({
  slides: z.array(z.object({
    index: z.number().int().min(0).max(LIMITS.slideCount - 1),
    slide: composedSlideSchema,
  }).strict()).min(1).max(10),
}).strict()

export const regeneratedSlideTextSchema = z.object({
  title: slideContentSchema.shape.title,
  bullets: slideContentSchema.shape.bullets.min(1),
  notes: slideNotesSchema.optional(),
}).strict()

export const addedSlidesSchema = z.object({
  slides: z.array(z.object({
    title: slideContentSchema.shape.title,
    bullets: z.array(trimmedString(1, LIMITS.bulletCharacters)).min(3).max(5),
    imagePrompt: trimmedString(1, LIMITS.imagePromptCharacters),
  }).strict()).min(1).max(10),
}).strict()

export const regeneratedImagePromptSchema = z.object({
  imagePrompt: trimmedString(1, LIMITS.imagePromptCharacters),
}).strict()

const paletteSchema = z.object({
  background: z.string(),
  foreground: z.string(),
  accent: z.string(),
  muted: z.string(),
}).strict()

const themeTokensSchema = z.object({
  canvasBackground: z.string(),
  surface: z.string(),
  surfaceElevated: z.string(),
  primaryText: z.string(),
  secondaryText: z.string(),
  mutedText: z.string(),
  accent: z.string(),
  accentSecondary: z.string(),
  accentSoft: z.string(),
  border: z.string(),
  shadow: z.string(),
  headingFont: z.string(),
  bodyFont: z.string(),
  headingScale: z.number(),
  bodyScale: z.number(),
  headingWeight: z.number(),
  lineHeight: z.number(),
  radius: z.number(),
  spacing: z.number(),
  card: z.object({ borderWidth: z.number(), borderEdge: z.enum(["all", "top"]) }).strict(),
  decoration: z.enum(["bar", "rule", "dots", "band", "duo", "square", "none"]),
  divider: z.enum(["none", "line", "accent"]).optional(),
  letterSpacing: z.number().optional(),
  accentTertiary: z.string().optional(),
  highlight: z.string().optional(),
  sizes: z.object({ title: z.number(), subtitle: z.number(), body: z.number() }).strict().optional(),
  imageTreatment: z.object({
    radius: z.number(),
    borderWidth: z.number(),
    borderColor: z.string(),
    shadow: z.string(),
  }).strict(),
}).strict()

export const slideThemeSchema = z.object({
  tokens: themeTokensSchema,
  name: themeNameSchema,
  backgroundClass: z.string(),
  textClass: z.string(),
  accentClass: z.string(),
  titleSize: z.string(),
  bulletSize: z.string(),
  fontFamily: z.string(),
  headingFont: z.string().optional(),
  bodyFont: z.string().optional(),
  minimumFontSize: z.number().min(10).max(32).optional(),
  spacing: z.object({
    safeMargin: z.number().min(24).max(160),
    gap: z.number().min(8).max(80),
  }).strict().optional(),
  palette: paletteSchema,
  gradient: z.object({
    enabled: z.boolean(),
    direction: z.enum(["top-bottom", "bottom-top", "left-right", "right-left"]),
    from: z.string(),
    to: z.string(),
  }).strict().optional(),
  overlay: z.object({
    enabled: z.boolean(),
    color: z.string(),
    opacity: z.number().min(0).max(1),
  }).strict().optional(),
  imageStyle: z.object({
    radius: z.number().min(0).max(100),
    shadow: z.boolean(),
    overlayOnImage: z.boolean(),
  }).strict().optional(),
  exportRules: z.object({
    pdf: z.object({ forceExactColors: z.boolean() }).strict().optional(),
    pptx: z.object({ allowOverlay: z.boolean() }).strict().optional(),
  }).strict().optional(),
}).strict()

export const artifactMetaSchema = z.object({
  status: z.enum(["ready", "loading", "error"]).optional(),
  error: z.string().nullable().optional(),
  lastCommandId: slideIdSchema.optional(),
  recentCommandIds: z.array(slideIdSchema).max(20).optional(),
  lastAction: z.enum([
    "create", "update", "regenerate", "manual-edit", "export", "undo", "redo",
  ]).nullable().optional(),
}).strict()

const slidesArtifactStateSchema = z.object({
  deck: slideDeckSchema,
  past: z.array(slideDeckSchema).max(LIMITS.snapshotCount).optional(),
  future: z.array(slideDeckSchema).max(LIMITS.snapshotCount).optional(),
  history: z.array(slideDeckSchema).max(LIMITS.snapshotCount).optional(),
  trash: z.array(z.object({
    slide: slideSchema,
    index: z.number().int().min(0),
    deletedAt: z.string().datetime(),
  }).strict()).max(LIMITS.trashCount).optional(),
}).strict()

export const slidesArtifactSchema = z.object({
  id: documentIdSchema,
  type: z.literal("slides"),
  title: trimmedString(1, LIMITS.deckTitleCharacters),
  version: z.number().int().positive(),
  state: slidesArtifactStateSchema,
  meta: artifactMetaSchema.optional(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
}).strict()

export const generatePresentationRequestSchema = z.object({
  topic: trimmedString(1, LIMITS.topicCharacters),
  audience: trimmedString(1, LIMITS.audienceCharacters).optional(),
  tone: trimmedString(1, LIMITS.toneCharacters).optional(),
  language: z.enum(["tr", "en"]).optional(),
  slideCount: z.number().int().min(LIMITS.generatedSlidesMinimum).max(LIMITS.generatedSlidesMaximum).optional(),
  themeName: themeNameSchema.optional(),
  customThemeId: documentIdSchema.optional(),
  visualStyle: trimmedString(1, LIMITS.visualStyleCharacters).optional(),
  instructions: trimmedString(1, LIMITS.instructionsCharacters).optional(),
  /** A draft holding the selected files; the deck is built from them. */
  documentId: documentIdSchema.optional(),
}).strict()

export const regenerateSlideRequestSchema = z.object({
  documentId: documentIdSchema,
  slideId: slideIdSchema,
  mode: z.enum(["text", "imagePrompt"]),
}).strict()

export const documentUpdateRequestSchema = z.object({
  version: z.number().int().positive(),
  title: trimmedString(1, LIMITS.deckTitleCharacters).optional(),
  subtitle: z.string().trim().max(LIMITS.deckTitleCharacters).optional(),
  language: trimmedString(2, 40).optional(),
  audience: trimmedString(1, LIMITS.audienceCharacters).optional(),
  tone: trimmedString(1, LIMITS.toneCharacters).optional(),
  aspectRatio: z.literal("16:9").optional(),
  themeName: themeNameSchema.optional(),
  /** null removes the custom theme; omitted keeps it. */
  customTheme: customThemeSchema.nullable().optional(),
  slides: z.array(slideSchema).max(LIMITS.slideCount)
    .refine(uniqueSlideIds, "Duplicate slide IDs are not allowed"),
  meta: deckMetaSchema.optional(),
}).strict()

export const documentMetadataRequestSchema = z.object({
  title: trimmedString(1, LIMITS.deckTitleCharacters).optional(),
  themeName: themeNameSchema.optional(),
}).strict().refine((value) => value.title !== undefined || value.themeName !== undefined, {
  message: "At least one metadata field is required",
})

/** A presentation is only started by a request the user wrote. */
export const createDocumentRequestSchema = z.object({
  prompt: trimmedString(1, LIMITS.chatMessageCharacters),
}).strict()

export const chatRequestSchema = z.object({
  text: trimmedString(1, LIMITS.chatMessageCharacters),
  commandId: slideIdSchema.optional(),
  activeSlideId: slideIdSchema.optional(),
  sourceMode: z.enum(["sources", "general"]).optional(),
  /** The picture attached in the chat, for commands such as "bu görseli ekle". */
  imageId: documentIdSchema.optional(),
}).strict()

export const imageGenerationRequestSchema = z.object({
  prompt: trimmedString(3, LIMITS.imagePromptCharacters),
  seed: z.union([z.number().int().min(0).max(2_147_483_647), z.string().regex(/^\d{1,10}$/)]).optional(),
  model: trimmedString(1, LIMITS.modelNameCharacters).optional(),
}).strict()

export const documentHistoryActionRequestSchema = z.object({
  action: z.enum(["undo", "redo"]),
}).strict()

export const emptyRequestSchema = z.object({}).strict()
export const exportRequestSchema = z.object({ documentId: documentIdSchema }).strict()

const assistantText = trimmedString(1, LIMITS.assistantTextCharacters)
const updateAllTitlesSchema = z.object({
  type: z.literal("UPDATE_ALL_TITLES"),
  assistantText,
  updates: z.array(z.object({
    slideId: slideIdSchema,
    title: slideContentSchema.shape.title,
  }).strict()).min(1).max(LIMITS.slideCount)
    .refine((updates) => new Set(updates.map((update) => update.slideId)).size === updates.length, {
      message: "Duplicate slide IDs are not allowed",
    }),
}).strict()

export const chatCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("UPDATE_SLIDE_TITLE"), assistantText, slideId: slideIdSchema, title: slideContentSchema.shape.title }).strict(),
  z.object({
    type: z.literal("UPDATE_SLIDE_CONTENT"),
    assistantText,
    slideId: slideIdSchema,
    title: slideContentSchema.shape.title.optional(),
    bullets: slideContentSchema.shape.bullets.min(1).optional(),
    notes: slideNotesSchema.optional(),
    imagePrompt: regeneratedImagePromptSchema.shape.imagePrompt.optional(),
  }).strict().refine((value) =>
    value.title !== undefined ||
    value.bullets !== undefined ||
    value.notes !== undefined ||
    value.imagePrompt !== undefined, {
    message: "At least one content field is required",
  }),
  updateAllTitlesSchema,
  z.object({ type: z.literal("UPDATE_SLIDE_IMAGE_PROMPT"), assistantText, slideId: slideIdSchema, imagePrompt: regeneratedImagePromptSchema.shape.imagePrompt }).strict(),
  z.object({ type: z.literal("UPDATE_SLIDE_LAYOUT"), assistantText, slideId: slideIdSchema, layout: slideLayoutSchema }).strict(),
  z.object({ type: z.literal("ADD_SLIDE"), assistantText, afterSlideId: slideIdSchema.optional(), slide: aiSlideSchema }).strict(),
  z.object({ type: z.literal("DELETE_SLIDE"), assistantText, slideId: slideIdSchema }).strict(),
  z.object({
    type: z.literal("REORDER_SLIDES"),
    assistantText,
    slideIds: z.array(slideIdSchema).min(1).max(LIMITS.slideCount)
      .refine((ids) => new Set(ids).size === ids.length, "Duplicate slide IDs are not allowed"),
  }).strict(),
  z.object({ type: z.literal("UPDATE_THEME"), assistantText, themeName: themeNameSchema }).strict(),
  z.object({ type: z.literal("NO_CHANGE"), assistantText }).strict(),
])

export { updateAllTitlesSchema }

export type CustomTheme = z.infer<typeof customThemeSchema>
export type CustomThemeInput = z.infer<typeof customThemeInputSchema>
export type ThemeFont = z.infer<typeof themeFontSchema>
export type Slide = z.infer<typeof slideSchema>
export type SlideDeck = z.infer<typeof slideDeckSchema>
export type SlideLayout = z.infer<typeof slideLayoutSchema>
export type SlideTheme = z.infer<typeof slideThemeSchema>
export type PresentationElement = z.infer<typeof presentationElementSchema>
export type ImageSource = z.infer<typeof imageSourceSchema>
export type PresentationPlan = z.infer<typeof presentationPlanSchema>
export type DeckMeta = z.infer<typeof deckMetaSchema>
export type SlidesArtifact = z.infer<typeof slidesArtifactSchema>
export type ChatCommand = z.infer<typeof chatCommandSchema>
export type GeneratedDeck = z.infer<typeof generatedDeckSchema>
