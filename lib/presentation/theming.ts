import { normalizeImagePrompt } from "@/lib/image/normalization"
import type { PresentationElement, Slide, SlideTheme } from "@/types/slide"
import { PRESENTATION_HEIGHT, PRESENTATION_WIDTH } from "@/lib/presentation/canonical"
import { lineCount, overlaps } from "@/lib/presentation/pictureLayout"

/**
 * The single place where a theme is applied to a slide. The editor canvas, the
 * PDF and the PPTX all render this output, so a theme looks the same everywhere.
 */
export type ElementRole = "title" | "subtitle" | "list" | "cardText" | "stat" | "quote" | "body" | "card" | "overlay" | "shape" | "image"

export type ResolvedBorder = { color: string; width: number; style: "solid" | "dashed" | "dotted"; edge: "all" | "top" }

export type ResolvedElement = Omit<PresentationElement, "border"> & {
  role: ElementRole
  border?: ResolvedBorder
  shadow?: string
  /** Smallest size the renderer may shrink to when measuring real text. */
  minFontSize?: number
  maxLines?: number
  bulletColor?: string
  itemGap?: number
  /** A side picture that is not available: it gives up its area and keeps only a small status strip. */
  collapsed?: boolean
  /** In em. */
  letterSpacing?: number
}

export type Decoration = {
  key: string
  x: number
  y: number
  width: number
  height: number
  color: string
  radius: number
}

export type SlideVisuals = {
  /** CSS background (may be a gradient). */
  background: string
  /** Solid equivalent for renderers without gradients. */
  backgroundColor: string
  decorations: Decoration[]
  elements: ResolvedElement[]
}

/** Values older documents stored as defaults; they follow the theme, anything else is a user choice. */
const LEGACY_FONTS = new Set(["Inter"])
const LEGACY_TEXT_COLORS = new Set(["#111827", "#475569"])
const LEGACY_FILLS = new Set(["#dbeafe", "#ffedd5", "#f1f5f9", "#e0f2fe", "rgba(3,7,18,0.58)", "rgba(3,7,18,0.52)"])
const LEGACY_RADII = new Set([18, 20, 22, 24])

type SizeRule = { defaults: number[]; min: number; max: number; heading?: boolean; size: "title" | "subtitle" | "body"; offset?: number }

const SIZE_RULES: Partial<Record<ElementRole, SizeRule>> = {
  title: { defaults: [48, 52, 58], min: 32, max: 56, heading: true, size: "title" },
  subtitle: { defaults: [22, 28], min: 20, max: 28, size: "subtitle" },
  list: { defaults: [26], min: 20, max: 28, size: "body" },
  cardText: { defaults: [22, 26], min: 20, max: 28, size: "body" },
  stat: { defaults: [30], min: 20, max: 34, size: "body", offset: 4 },
  quote: { defaults: [34], min: 22, max: 34, size: "body", offset: 8 },
}

function isFullCanvas(element: PresentationElement) {
  return element.width >= 0.99 && element.height >= 0.99
}

function roleOf(element: PresentationElement, slide: Slide, titleId: string | undefined): ElementRole {
  if (element.type === "image") return "image"
  if (element.type === "list") return "list"
  if (element.type === "stat") return "stat"
  if (element.type === "quote") return "quote"
  if (element.type === "shape") {
    if (isFullCanvas(element)) return "overlay"
    return !element.backgroundColor || LEGACY_FILLS.has(element.backgroundColor) ? "card" : "shape"
  }
  if (element.id === titleId) return "title"
  if (slide.subtitle && element.text === slide.subtitle) return "subtitle"
  return slide.bullets.includes(element.text ?? "") ? "cardText" : "body"
}

/** Where a collapsed picture leaves its retry strip: below the content, never on top of it. */
const STATUS_STRIP = { x: 0.45, y: 0.9, width: 0.5, height: 0.085 }

/** A picture that is not there and will not arrive: no address and nothing to generate from. */
const hasNoPicture = (element: PresentationElement) => element.type === "image" && !element.imageUrl
  && Boolean(element.imageFallback || normalizeImagePrompt(element.imagePrompt ?? "").length < 3)

/** The elements stretched along one axis over their own span and the picture's. */
function grow(elements: PresentationElement[], image: PresentationElement, at: "x" | "y", size: "width" | "height") {
  const changes = new Map<string, PresentationElement>()
  if (!elements.length) return changes
  const start = Math.min(...elements.map((element) => element[at]))
  const end = Math.max(...elements.map((element) => element[at] + element[size]))
  const from = Math.min(start, image[at])
  const scale = (Math.max(end, image[at] + image[size]) - from) / (end - start)
  for (const element of elements) changes.set(element.id, { ...element, [at]: from + (element[at] - start) * scale, [size]: element[size] * scale })
  return changes
}

/**
 * Hands the area of unavailable side pictures to the text or cards that sat beside
 * them, so a slide without its picture is a text slide and never an empty box.
 */
function reclaimImageSpace(elements: PresentationElement[], unavailable: ReadonlySet<string> | undefined) {
  const collapsed = new Set<string>()
  const missing = (element: PresentationElement) => hasNoPicture(element) || (element.type === "image" && Boolean(unavailable?.has(element.id)))
  let next = elements
  // A cover without its picture also loses the darkening that was laid over it.
  if (elements.some((element) => isFullCanvas(element) && missing(element))
    && !elements.some((element) => element.type === "image" && isFullCanvas(element) && !missing(element))) {
    next = next.filter((element) => !(element.type === "shape" && isFullCanvas(element)))
  }
  for (const image of elements) {
    if (image.type !== "image" || !missing(image)) continue
    if (isFullCanvas(image)) {
      collapsed.add(image.id)
      next = next.map((element) => element.id === image.id ? { ...element, ...STATUS_STRIP, zIndex: 90 } : element)
      continue
    }
    collapsed.add(image.id)
    const content = next.filter((element) => element.type !== "image" && !isFullCanvas(element))
    const beside = content.filter((element) =>
      element.y < image.y + image.height && element.y + element.height > image.y
      && (element.x + element.width <= image.x + 0.01 || element.x >= image.x + image.width - 0.01))
    // A picture above or below the text frees height instead of width.
    const stacked = beside.length ? [] : content.filter((element) => element.y >= 0.24
      && element.x < image.x + image.width && element.x + element.width > image.x
      && (element.y + element.height <= image.y + 0.01 || element.y >= image.y + image.height - 0.01))
    const widened = grow(beside, image, "x", "width")
    const changes = widened.size ? widened : grow(stacked, image, "y", "height")
    // The room is not free when another picture stands in it.
    const taken = elements.some((other) => other !== image && other.type === "image" && !missing(other) && !isFullCanvas(other)
      && [...changes.values()].some((box) => overlaps(box, other)))
    next = next.map((element) => {
      if (element.id === image.id) return { ...element, ...STATUS_STRIP, zIndex: 90 }
      const change = taken ? undefined : changes.get(element.id)
      return change ?? element
    })
  }
  return { elements: next, collapsed }
}

export function fitFontSize(args: {
  texts: string[]
  width: number
  height: number
  target: number
  minimum: number
  lineHeight: number
  glyphWidth?: number
  itemGap?: number
  maxLines?: number
}) {
  for (let size = args.target; size > args.minimum; size -= 1) {
    const perLine = Math.max(1, Math.floor(args.width / (size * (args.glyphWidth ?? 0.54))))
    const lines = args.texts.reduce((total, text) => total + lineCount(text, perLine), 0)
    const height = lines * size * args.lineHeight + (args.itemGap ?? 0) * Math.max(0, args.texts.length - 1)
    if (height <= args.height && (!args.maxLines || lines <= args.maxLines)) return size
  }
  return args.minimum
}

function decorationsFor(theme: SlideTheme, slide: Slide, elements: ResolvedElement[]): Decoration[] {
  const { accent, accentSecondary, border, decoration } = theme.tokens
  const title = elements.find((element) => element.role === "title")
  if (!title) return []
  const left = title.x * PRESENTATION_WIDTH
  const above = Math.max(14, title.y * PRESENTATION_HEIGHT - 22)
  const below = (title.y + title.height) * PRESENTATION_HEIGHT + 10
  const box = (key: string, x: number, y: number, width: number, height: number, color: string, radius = 0) =>
    ({ key, x, y, width, height, color, radius })
  const lineWidth = title.width * PRESENTATION_WIDTH
  const divider = theme.tokens.divider === "line"
    ? [box("divider", left, below, lineWidth, 2, border)]
    : theme.tokens.divider === "accent"
      ? [box("divider", left, below, lineWidth, 2, border), box("divider-accent", left, below - 2, 120, 6, accent)]
      : []
  const accents = ((): Decoration[] => {
  switch (decoration) {
    case "none": return []
    case "bar": return [box("bar", left, above, 72, 8, accent, 4)]
    case "rule": return [
      box("hairline", left, below, title.width * PRESENTATION_WIDTH, 2, border),
      box("rule", left, below - 2, 120, 6, accent),
    ]
    case "dots": return [
      box("dot-1", left, above - 4, 16, 16, accent, 8),
      box("dot-2", left + 24, above - 4, 16, 16, accentSecondary, 8),
      box("dot-3", left + 48, above - 4, 16, 16, theme.tokens.accentTertiary ?? theme.tokens.primaryText, 8),
    ]
    case "band": return [
      box("band", 0, 0, 14, PRESENTATION_HEIGHT, accent),
      box("underline", left, below, 96, 4, accentSecondary),
    ]
    case "duo": return [
      box("duo-1", left, above, 64, 6, accent, 3),
      box("duo-2", left + 70, above, 36, 6, accentSecondary, 3),
      ...(theme.tokens.accentTertiary ? [box("duo-3", left + 112, above, 20, 6, theme.tokens.accentTertiary, 3)] : []),
    ]
    case "square": return [box("square", left, above - 4, 14, 14, accent)]
  }
  })()
  return [...accents, ...divider]
}

export function resolveSlideVisuals(
  slide: Slide,
  theme: SlideTheme,
  options: { unavailableImages?: ReadonlySet<string> } = {},
): SlideVisuals {
  const tokens = theme.tokens
  const { elements: visible, collapsed } = reclaimImageSpace(
    (slide.elements ?? []).filter((element) => !element.hidden),
    options.unavailableImages,
  )
  const texts = visible.filter((element) => element.type === "text")
  const titleId = (texts.find((element) => element.text === slide.title)
    ?? [...texts].sort((left, right) => (right.fontSize ?? 0) - (left.fontSize ?? 0))
      .find((element) => (element.fontSize ?? 0) >= 40))?.id
  const onOverlay = visible.some((element) => element.type === "shape" && isFullCanvas(element))
  const imageCount = visible.filter((element) => element.type === "image").length

  // A palette with three accents takes turns on the cards of a slide.
  const accents = tokens.accentTertiary ? [tokens.accent, tokens.accentSecondary, tokens.accentTertiary] : null
  let cardCount = 0

  const elements = visible.map((element): ResolvedElement => {
    const role = roleOf(element, slide, titleId)
    const base: ResolvedElement = {
      ...element,
      role,
      border: element.border ? { ...element.border, edge: "all" } : undefined,
    }
    if (role === "image") {
      if (collapsed.has(element.id)) return { ...base, collapsed: true, radius: 0, border: undefined }
      if (isFullCanvas(element)) return { ...base, radius: 0 }
      // A picture still on its way is not framed: a frame around nothing reads as an empty box.
      if (!element.imageUrl) return { ...base, border: undefined, shadow: undefined }
      const treatment = tokens.imageTreatment
      return {
        ...base,
        radius: element.radius === undefined || LEGACY_RADII.has(element.radius) ? treatment.radius : element.radius,
        border: base.border ?? (treatment.borderWidth
          ? { color: treatment.borderColor, width: treatment.borderWidth, style: "solid", edge: "all" }
          : undefined),
        shadow: treatment.shadow,
      }
    }
    if (role === "overlay") {
      const overlay = theme.overlay ?? { color: "#000000", opacity: 0.6 }
      return { ...base, backgroundColor: overlay.color, opacity: overlay.opacity }
    }
    const radius = element.radius === undefined || LEGACY_RADII.has(element.radius) ? tokens.radius : element.radius
    const cardBorder: ResolvedBorder | undefined = tokens.card.borderWidth
      ? {
          color: tokens.card.borderEdge === "top" ? tokens.accent : tokens.border,
          width: tokens.card.borderWidth,
          style: "solid",
          edge: tokens.card.borderEdge,
        }
      : undefined
    if (role === "card") {
      const accented: ResolvedBorder | undefined = accents
        ? { color: accents[cardCount++ % accents.length], width: 4, style: "solid", edge: "top" }
        : cardBorder
      return { ...base, backgroundColor: tokens.surface, radius, border: base.border ?? accented, shadow: tokens.shadow }
    }
    if (role === "shape") return base

    const rule = SIZE_RULES[role]
    const heading = role === "title"
    const scale = rule?.heading ? tokens.headingScale : tokens.bodyScale
    const stored = element.fontSize ?? rule?.defaults[0] ?? 30
    const themed = rule && rule.defaults.includes(stored)
    const locked = element.sizeLocked ? element.fontSize : undefined
    const chosen = themed && tokens.sizes ? tokens.sizes[rule.size] + (rule.offset ?? 0) : undefined
    const target = locked ?? chosen ?? (themed ? Math.min(rule.max, Math.max(rule.min, Math.round(stored * scale))) : stored)
    // A size the user picked is never shrunk; other text never goes below a readable size.
    const minimum = locked ?? Math.min(target, rule?.min ?? theme.minimumFontSize ?? 18)
    const letterSpacing = element.letterSpacing ?? tokens.letterSpacing ?? 0
    const customColor = element.color
      && !LEGACY_TEXT_COLORS.has(element.color.toLowerCase())
      && !(onOverlay && element.color.toLowerCase() === "#ffffff")
    const themeColor = onOverlay
      ? "#ffffff"
      : role === "subtitle" || role === "cardText" ? tokens.secondaryText : tokens.primaryText
    const standalone = role === "stat" || role === "quote"
    // 1.12 and 1.3 are defaults old documents stored; anything else is a choice.
    const lineHeight = element.lineHeight && element.lineHeight !== 1.12 && element.lineHeight !== 1.3
      ? element.lineHeight
      : heading ? 1.14 : tokens.lineHeight
    const padding = element.padding ?? 0
    const itemGap = role === "list" ? Math.round(tokens.spacing * 0.6) : 0
    const indent = role === "list" ? 28 : 0
    const contents = role === "list" ? element.items ?? [] : [element.text ?? ""]
    const fontFamily = element.fontFamily && !LEGACY_FONTS.has(element.fontFamily)
      ? element.fontFamily
      : heading ? tokens.headingFont : tokens.bodyFont
    // A title keeps to two lines unless the user typed more.
    const maxLines = heading && !locked ? Math.max(2, (element.text ?? "").split("\n").length) : undefined
    const fit = (height: number) => fitFontSize({
      texts: contents,
      width: element.width * PRESENTATION_WIDTH - padding * 2 - indent,
      height: element.height * PRESENTATION_HEIGHT - padding * 2,
      target,
      minimum,
      lineHeight: height,
      itemGap,
      maxLines,
      glyphWidth: (heading ? 0.56 : 0.53) + letterSpacing,
    })
    let spacing = lineHeight
    let fontSize = fit(spacing)
    const tight = 1.15
    if (!heading && fontSize === minimum && spacing > tight
      && textHeight({ ...base, lineHeight: spacing, itemGap }, fontSize) > element.height * PRESENTATION_HEIGHT) {
      spacing = tight
      fontSize = fit(spacing)
    }
    return {
      ...base,
      fontFamily,
      fontWeight: heading && (element.fontWeight ?? 800) === 800 ? tokens.headingWeight : element.fontWeight ?? 500,
      lineHeight: spacing,
      itemGap,
      maxLines,
      minFontSize: minimum,
      fontSize,
      color: customColor ? element.color : themeColor,
      letterSpacing: letterSpacing || undefined,
      bulletColor: onOverlay ? tokens.accentSecondary : tokens.accent,
      ...(standalone ? {
        backgroundColor: !element.backgroundColor || LEGACY_FILLS.has(element.backgroundColor) ? tokens.surface : element.backgroundColor,
        radius,
        border: base.border ?? cardBorder,
        shadow: tokens.shadow,
      } : {}),
    }
  })

  // A slide whose only picture was removed still keeps its theme decorations.
  const decorations = imageCount && elements.some((element) => element.role === "image" && isFullCanvas(element))
    ? decorationsFor(theme, slide, elements).filter((item) => item.key !== "band")
    : decorationsFor(theme, slide, elements)

  const gradient = theme.gradient
  const direction = gradient?.enabled
    ? { "top-bottom": "180deg", "bottom-top": "0deg", "left-right": "90deg", "right-left": "270deg" }[gradient.direction]
    : undefined
  return {
    background: slide.background?.color
      ?? (direction ? `linear-gradient(${direction}, ${gradient!.from}, ${gradient!.to})` : tokens.canvasBackground),
    backgroundColor: slide.background?.color ?? tokens.canvasBackground,
    decorations,
    elements,
  }
}

export function borderCss(border: ResolvedBorder | undefined) {
  if (!border) return {}
  const value = `${border.width}px ${border.style} ${border.color}`
  return border.edge === "top" ? { borderTop: value } : { border: value }
}

/** Height in canvas pixels that a resolved text element needs at its size. */
export function textHeight(element: ResolvedElement, fontSize = element.fontSize ?? 30) {
  const padding = (element.padding ?? 0) * 2
  const width = element.width * PRESENTATION_WIDTH - padding - (element.type === "list" ? 28 : 0)
  const glyph = (element.role === "title" ? 0.56 : 0.53) + (element.letterSpacing ?? 0)
  const perLine = Math.max(1, Math.floor(width / (fontSize * glyph)))
  const texts = element.type === "list" ? element.items ?? [] : [element.text ?? ""]
  const lines = texts.reduce((total, text) => total + lineCount(text, perLine), 0)
  return lines * fontSize * (element.lineHeight ?? 1.2) + (element.itemGap ?? 0) * Math.max(0, texts.length - 1) + padding
}
