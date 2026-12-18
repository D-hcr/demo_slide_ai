import { z } from "zod"
import { LIMITS } from "@/server/validation/limits"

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

export const deckMetaSchema = z.object({
  topic: trimmedString(1, LIMITS.topicCharacters).optional(),
  audience: trimmedString(1, LIMITS.audienceCharacters).optional(),
  tone: trimmedString(1, LIMITS.toneCharacters).optional(),
}).strict()

export const slideContentSchema = z.object({
  title: trimmedString(1, LIMITS.slideTitleCharacters),
  bullets: z.array(trimmedString(1, LIMITS.bulletCharacters)).max(LIMITS.bulletCount),
}).strict()

export const slideImageSchema = z.object({
  imagePrompt: z.string().trim().max(LIMITS.imagePromptCharacters),
  imageUrl: z.string().trim().url().max(LIMITS.imageUrlCharacters).optional(),
}).strict()

export const slideNotesSchema = z.string().max(LIMITS.speakerNotesCharacters)

const normalizedCoordinate = z.number().finite().min(0).max(1)
const colorValue = z.string().trim().min(1).max(100)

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
  backgroundColor: colorValue.optional(),
  border: borderSchema.optional(),
  radius: z.number().finite().min(0).max(100).optional(),
  opacity: z.number().finite().min(0).max(1).default(1),
  padding: z.number().finite().min(0).max(64).optional(),
  text: z.string().max(LIMITS.elementTextCharacters).optional(),
  items: z.array(z.string().trim().min(1).max(LIMITS.bulletCharacters)).max(LIMITS.bulletCount).optional(),
  imageUrl: slideImageSchema.shape.imageUrl,
  imagePrompt: slideImageSchema.shape.imagePrompt.optional(),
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
  background: z.object({
    color: colorValue.optional(),
    imageUrl: slideImageSchema.shape.imageUrl,
  }).strict().optional(),
  style: slideStyleSchema.optional(),
  notes: slideNotesSchema.optional(),
}).strict()

export const aiSlideSchema = slideSchema.omit({
  id: true,
  imageUrl: true,
  style: true,
  elements: true,
  background: true,
}).strict()

export const composedSlideSchema = aiSlideSchema.extend({
  type: slideTypeSchema,
  layout: slideLayoutSchema,
  visualBrief: trimmedString(1, LIMITS.imagePromptCharacters),
}).strict()

function uniqueSlideIds(slides: Array<{ id: string }>) {
  return new Set(slides.map((slide) => slide.id)).size === slides.length
}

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

export const composedSlidesBatchSchema = z.object({
  slides: z.array(z.object({
    index: z.number().int().min(0).max(LIMITS.slideCount - 1),
    slide: composedSlideSchema,
  }).strict()).min(1).max(3),
}).strict()

export const presentationPlanSlideSchema = z.object({
  index: z.number().int().min(0).max(LIMITS.slideCount - 1),
  purpose: trimmedString(1, 300),
  keyMessage: trimmedString(1, 300),
  density: z.enum(["light", "balanced", "detailed"]),
  type: slideTypeSchema,
  layout: slideLayoutSchema,
  visualIdea: trimmedString(1, LIMITS.imagePromptCharacters),
}).strict()

export const presentationPlanSchema = z.object({
  objective: trimmedString(1, 500),
  audienceLevel: trimmedString(1, 200),
  narrative: trimmedString(1, 1_000),
  sections: z.array(trimmedString(1, 200)).min(2).max(8),
  slides: z.array(presentationPlanSlideSchema).min(8).max(10),
}).strict().transform((plan) => {
  const oneBased = plan.slides.every((slide, index) => slide.index === index + 1)
  return oneBased
    ? { ...plan, slides: plan.slides.map((slide, index) => ({ ...slide, index })) }
    : plan
}).refine((plan) => plan.slides.every((slide, index) => slide.index === index), {
  message: "Plan slide indexes must be sequential",
  path: ["slides"],
})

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

export const regeneratedImagePromptSchema = z.object({
  imagePrompt: trimmedString(1, LIMITS.imagePromptCharacters),
}).strict()

const paletteSchema = z.object({
  background: z.string(),
  foreground: z.string(),
  accent: z.string(),
  muted: z.string(),
}).strict()

export const slideThemeSchema = z.object({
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
  lastAction: z.enum([
    "create", "update", "regenerate", "manual-edit", "export", "undo", "redo",
  ]).nullable().optional(),
}).strict()

const slidesArtifactStateSchema = z.object({
  deck: slideDeckSchema,
  past: z.array(slideDeckSchema).max(LIMITS.snapshotCount).optional(),
  future: z.array(slideDeckSchema).max(LIMITS.snapshotCount).optional(),
  history: z.array(slideDeckSchema).max(LIMITS.snapshotCount).optional(),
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

export const createDocumentRequestSchema = z.object({
  title: trimmedString(1, LIMITS.deckTitleCharacters).optional(),
  themeName: themeNameSchema.optional(),
}).strict()

export const chatRequestSchema = z.object({
  text: trimmedString(1, LIMITS.chatMessageCharacters),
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

export type Slide = z.infer<typeof slideSchema>
export type SlideDeck = z.infer<typeof slideDeckSchema>
export type SlideLayout = z.infer<typeof slideLayoutSchema>
export type SlideTheme = z.infer<typeof slideThemeSchema>
export type PresentationElement = z.infer<typeof presentationElementSchema>
export type PresentationPlan = z.infer<typeof presentationPlanSchema>
export type DeckMeta = z.infer<typeof deckMetaSchema>
export type SlidesArtifact = z.infer<typeof slidesArtifactSchema>
export type ChatCommand = z.infer<typeof chatCommandSchema>
export type GeneratedDeck = z.infer<typeof generatedDeckSchema>
