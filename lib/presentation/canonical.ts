import type {
  DeckMeta,
  PresentationElement,
  Slide,
  SlideDeck,
  SlideLayout,
} from "@/types/slide"
import { stripCitations } from "@/lib/knowledge/shared"

export const PRESENTATION_WIDTH = 1280
export const PRESENTATION_HEIGHT = 720
export const PRESENTATION_ASPECT_RATIO = "16:9" as const

type IdFactory = () => string

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value))
}

function legacyLayout(layout: Slide["layout"]): SlideLayout {
  if (layout === "text-left") return "text-image"
  if (layout === "image-left") return "image-text"
  return layout ?? "text-image"
}

export function inferSlideType(layout: Slide["layout"]): NonNullable<Slide["type"]> {
  switch (legacyLayout(layout)) {
    case "title-cover": return "title"
    case "agenda": return "overview"
    case "section-divider": return "section"
    case "comparison": return "comparison"
    case "timeline": return "timeline"
    case "process": return "process"
    case "statistics": return "statistics"
    case "cards-grid": return "cards"
    case "quote-fact": return "quote"
    case "summary": return "summary"
    case "questions-closing": return "questions"
    default: return "content"
  }
}

function elementBase(
  id: string,
  type: PresentationElement["type"],
  box: Pick<PresentationElement, "x" | "y" | "width" | "height">,
  zIndex: number
): PresentationElement {
  return {
    id,
    type,
    ...box,
    rotation: 0,
    zIndex,
    opacity: 1,
    hidden: false,
  }
}

function textElement(args: {
  id: string
  text: string
  box: Pick<PresentationElement, "x" | "y" | "width" | "height">
  fontSize: number
  fontWeight?: number
  alignment?: PresentationElement["alignment"]
  zIndex?: number
}): PresentationElement {
  return {
    ...elementBase(args.id, "text", args.box, args.zIndex ?? 2),
    text: args.text,
    fontSize: args.fontSize,
    fontWeight: args.fontWeight ?? 500,
    alignment: args.alignment ?? "left",
    padding: 0,
  }
}

function listElement(
  id: string,
  items: string[],
  box: Pick<PresentationElement, "x" | "y" | "width" | "height">
): PresentationElement {
  return {
    ...elementBase(id, "list", box, 2),
    items,
    fontSize: 26,
    fontWeight: 450,
    padding: 6,
  }
}

function imageElement(
  id: string,
  slide: Slide,
  box: Pick<PresentationElement, "x" | "y" | "width" | "height">,
  zIndex = 1
): PresentationElement {
  return {
    ...elementBase(id, "image", box, zIndex),
    imagePrompt: slide.imagePrompt,
    ...(slide.imageUrl ? { imageUrl: slide.imageUrl } : {}),
    crop: { objectFit: "cover", zoom: 1, focalX: 0.5, focalY: 0.5 },
    altText: slide.visualBrief || slide.title,
  }
}

export function buildDefaultElements(slide: Slide, idFactory?: IdFactory): PresentationElement[] {
  let index = 0
  const nextId = (role: string) => idFactory?.() ?? `${slide.id}:${role}:${++index}`
  const layout = legacyLayout(slide.layout)
  const title = slide.title || "Başlıksız"
  const subtitle = slide.subtitle || ""
  const bullets = (slide.bullets ?? []).filter((item) => item.trim())

  const overlay = (): PresentationElement =>
    elementBase(nextId("overlay"), "shape", { x: 0, y: 0, width: 1, height: 1 }, 1)

  if (layout === "title-cover" || layout === "section-divider") {
    return [
      imageElement(nextId("image"), slide, { x: 0, y: 0, width: 1, height: 1 }, 0),
      overlay(),
      textElement({
        id: nextId("title"),
        text: title,
        box: { x: 0.08, y: 0.28, width: 0.72, height: 0.22 },
        fontSize: 58,
        fontWeight: 800,
        zIndex: 3,
      }),
      ...(subtitle ? [textElement({
        id: nextId("subtitle"),
        text: subtitle,
        box: { x: 0.08, y: 0.54, width: 0.62, height: 0.12 },
        fontSize: 28,
        zIndex: 3,
      })] : []),
    ]
  }

  if (layout === "full-image") {
    return [
      imageElement(nextId("image"), slide, { x: 0, y: 0, width: 1, height: 1 }, 0),
      overlay(),
      textElement({ id: nextId("title"), text: title, box: { x: 0.07, y: 0.12, width: 0.72, height: 0.2 }, fontSize: 52, fontWeight: 800, zIndex: 3 }),
      { ...listElement(nextId("list"), bullets, { x: 0.07, y: 0.38, width: 0.6, height: 0.5 }), zIndex: 3 },
    ]
  }

  const titleElement = textElement({
    id: nextId("title"),
    text: title,
    box: { x: 0.07, y: 0.08, width: 0.86, height: 0.16 },
    fontSize: 48,
    fontWeight: 800,
  })

  if (["agenda", "summary", "questions-closing"].includes(layout)) {
    return [
      titleElement,
      listElement(nextId("list"), bullets, { x: 0.1, y: 0.29, width: 0.8, height: 0.62 }),
    ]
  }

  const card = (id: string, box: Pick<PresentationElement, "x" | "y" | "width" | "height">) =>
    elementBase(id, "shape", box, 0)

  if (layout === "comparison") {
    const midpoint = Math.max(1, Math.ceil(bullets.length / 2))
    return [
      titleElement,
      card(nextId("left-card"), { x: 0.07, y: 0.29, width: 0.42, height: 0.6 }),
      card(nextId("right-card"), { x: 0.51, y: 0.29, width: 0.42, height: 0.6 }),
      listElement(nextId("left-list"), bullets.slice(0, midpoint), { x: 0.09, y: 0.33, width: 0.38, height: 0.52 }),
      listElement(nextId("right-list"), bullets.slice(midpoint), { x: 0.53, y: 0.33, width: 0.38, height: 0.52 }),
    ]
  }

  if (["timeline", "process", "cards-grid"].includes(layout)) {
    // Up to three cards share a row; four or five wrap so the text stays readable.
    const items = bullets.slice(0, 6)
    const columns = items.length === 4 ? 2 : Math.min(3, Math.max(1, items.length))
    const rows = Math.max(1, Math.ceil(items.length / columns))
    const gap = 0.02
    const width = (0.86 - gap * (columns - 1)) / columns
    // A single row does not need the full height; shorter cards avoid large empty boxes.
    const area = rows === 1 ? 0.44 : 0.62
    const height = (area - gap * 1.5 * (rows - 1)) / rows
    return [
      titleElement,
      ...items.flatMap((item, itemIndex) => {
        const x = 0.07 + (itemIndex % columns) * (width + gap)
        const y = (rows === 1 ? 0.34 : 0.29) + Math.floor(itemIndex / columns) * (height + gap * 1.5)
        return [
          card(nextId(`card-${itemIndex}`), { x, y, width, height }),
          textElement({ id: nextId(`step-${itemIndex}`), text: item, box: { x: x + 0.018, y: y + 0.03, width: width - 0.036, height: height - 0.05 }, fontSize: 26, fontWeight: 600 }),
        ]
      }),
    ]
  }

  if (layout === "statistics") {
    return [
      titleElement,
      ...bullets.slice(0, 4).map((item, itemIndex) => ({
        ...textElement({
          id: nextId(`stat-${itemIndex}`),
          text: item,
          box: { x: 0.07 + (itemIndex % 2) * 0.44, y: 0.29 + Math.floor(itemIndex / 2) * 0.31, width: 0.42, height: 0.28 },
          fontSize: 30,
          fontWeight: 800,
          alignment: "center",
        }),
        type: "stat" as const,
        padding: 18,
      })),
    ]
  }

  if (layout === "quote-fact") {
    return [
      titleElement,
      {
        ...textElement({ id: nextId("quote"), text: bullets.join("\n"), box: { x: 0.12, y: 0.31, width: 0.76, height: 0.54 }, fontSize: 34, fontWeight: 600, alignment: "center" }),
        type: "quote" as const,
        padding: 28,
      },
    ]
  }

  const imageFirst = layout === "image-text"
  const textX = imageFirst ? 0.51 : 0.07
  const imageX = imageFirst ? 0.07 : 0.57
  const elements: PresentationElement[] = [
    titleElement,
    listElement(nextId("list"), bullets, { x: textX, y: 0.29, width: 0.42, height: 0.6 }),
    imageElement(nextId("image"), slide, { x: imageX, y: 0.29, width: 0.36, height: 0.6 }),
  ]

  return elements
}

/** A slide written from files shows its sources beside it, never inside its text. */
function withoutSourceMarkers(slide: Slide): Slide {
  if (!slide.sources?.length) return slide
  const names = slide.sources.map((source) => source.sourceFileName)
  const clean = (value: string) => stripCitations(value, names)
  return {
    ...slide,
    title: clean(slide.title) || slide.title,
    ...(slide.subtitle ? { subtitle: clean(slide.subtitle) } : {}),
    bullets: (slide.bullets ?? []).map(clean),
    ...(slide.elements ? {
      elements: slide.elements.map((element) => ({
        ...element,
        ...(element.text ? { text: clean(element.text) } : {}),
        ...(element.items ? { items: element.items.map(clean).filter(Boolean) } : {}),
      })),
    } : {}),
  }
}

export function canonicalizeSlide(input: Slide, idFactory?: IdFactory): Slide {
  const slide = withoutSourceMarkers(input)
  const layout = legacyLayout(slide.layout)
  const normalized: Slide = {
    ...slide,
    type: slide.type ?? inferSlideType(layout),
    layout,
    subtitle: slide.subtitle?.trim() || undefined,
    bullets: (slide.bullets ?? []).map((item) => item.trim()).filter(Boolean),
    speakerNotes: slide.speakerNotes ?? slide.notes,
    notes: slide.notes ?? slide.speakerNotes,
    visualBrief: slide.visualBrief?.trim() || slide.imagePrompt,
  }
  return {
    ...normalized,
    elements: normalized.elements?.length
      ? normalized.elements.map((element) => ({
          ...element,
          x: clamp(element.x, 0, 1 - element.width),
          y: clamp(element.y, 0, 1 - element.height),
        }))
      : buildDefaultElements(normalized, idFactory),
  }
}

/** The element that renders the slide title: an exact match, else the largest top text. */
export function findTitleElement(slide: Slide) {
  const texts = (slide.elements ?? []).filter((element) => element.type === "text")
  return texts.find((element) => element.text === slide.title)
    ?? [...texts].sort((left, right) => (right.fontSize ?? 0) - (left.fontSize ?? 0) || left.y - right.y)
      .find((element) => element.text !== slide.subtitle && !slide.bullets.includes(element.text ?? ""))
}

/** Changes the title and only the element that shows it. */
export function setSlideTitle(slide: Slide, title: string): Slide {
  const titleId = findTitleElement(slide)?.id
  return {
    ...slide,
    title,
    ...(slide.elements
      ? { elements: slide.elements.map((element) => element.id === titleId ? { ...element, text: title } : element) }
      : {}),
  }
}

function sameItems(left: string[], right: string[]) {
  return left.length === right.length && left.every((item, index) => item === right[index])
}

export function synchronizeSlideElements(previous: Slide, updated: Slide): Slide {
  const titleId = findTitleElement(previous)?.id
  const bulletsChanged = !sameItems(previous.bullets, updated.bullets)
  const imageChanged = previous.imagePrompt !== updated.imagePrompt || previous.imageUrl !== updated.imageUrl
  const elements = previous.elements ?? []
  const lists = elements.filter((element) => element.type === "list")
  // One card/step/stat element per bullet: keep them aligned with the new bullets.
  const itemElements = elements.filter((element) =>
    element.type !== "list" && element.text !== undefined && element.id !== titleId
    && previous.bullets.includes(element.text))

  if (bulletsChanged && itemElements.length && itemElements.length !== updated.bullets.length) {
    const rebuilt = buildDefaultElements(updated)
    const image = elements.find((element) => element.type === "image")
    return canonicalizeSlide({
      ...updated,
      elements: rebuilt.map((element) => element.type === "image" && image ? { ...image, imagePrompt: updated.imagePrompt } : element),
    })
  }

  // Only the slide's own picture follows the slide fields; added ones are left alone.
  const pictures = elements.filter((element) => element.type === "image")
  const primaryPicture = (pictures.find((element) => !element.hidden) ?? pictures.find((element) => !element.imageUrl))?.id

  let listOffset = 0
  return canonicalizeSlide({
    ...updated,
    elements: elements.map((element) => {
      if (element.type === "list") {
        if (!bulletsChanged) return element
        const size = Math.ceil(updated.bullets.length / lists.length)
        const items = updated.bullets.slice(listOffset, listOffset + size)
        listOffset += size
        return { ...element, items }
      }
      if (element.type === "image") {
        if (!imageChanged || element.id !== primaryPicture) return element
        return {
          ...element,
          imagePrompt: updated.imagePrompt,
          imageFallback: false,
          hidden: false,
          imageUrl: updated.imageUrl,
          imageSource: updated.imageUrl === element.imageUrl ? element.imageSource : undefined,
          altText: element.altText || updated.visualBrief || updated.title,
        }
      }
      if (element.id === titleId) return { ...element, text: updated.title }
      if (element.type === "text" && previous.subtitle && element.text === previous.subtitle) {
        return { ...element, text: updated.subtitle ?? "" }
      }
      const position = bulletsChanged ? previous.bullets.indexOf(element.text ?? "") : -1
      return position >= 0 ? { ...element, text: updated.bullets[position] } : element
    }),
  })
}

export function canonicalizeDeck(deck: SlideDeck, idFactory?: IdFactory): SlideDeck {
  return {
    ...deck,
    subtitle: deck.subtitle?.trim() || undefined,
    language: deck.language?.trim() || "tr",
    audience: deck.audience?.trim() || deck.meta?.audience,
    tone: deck.tone?.trim() || deck.meta?.tone,
    aspectRatio: PRESENTATION_ASPECT_RATIO,
    slides: deck.slides.map((slide) => canonicalizeSlide(slide, idFactory)),
  }
}

export function assignServerIdsForUpdate(
  current: SlideDeck,
  candidate: SlideDeck,
  idFactory: IdFactory
): SlideDeck {
  const existingSlides = new Map(current.slides.map((slide) => [slide.id, slide]))
  const usedSlideIds = new Set<string>()
  const slides = candidate.slides.map((incoming) => {
    const existing = existingSlides.get(incoming.id)
    const slideId = existing && !usedSlideIds.has(existing.id) ? existing.id : idFactory()
    usedSlideIds.add(slideId)
    const existingElementIds = new Set(existing?.elements?.map((element) => element.id) ?? [])
    const usedElementIds = new Set<string>()
    const withCanonical = canonicalizeSlide({ ...incoming, id: slideId }, idFactory)
    const elements = (withCanonical.elements ?? []).map((element) => {
      const id = existingElementIds.has(element.id) && !usedElementIds.has(element.id)
        ? element.id
        : idFactory()
      usedElementIds.add(id)
      return { ...element, id }
    })
    return { ...withCanonical, id: slideId, elements }
  })
  return canonicalizeDeck({ ...candidate, id: current.id, slides })
}

function cleanMeta(meta: DeckMeta | undefined) {
  if (!meta) return undefined
  const cleaned = Object.fromEntries(
    Object.entries(meta).filter(([, value]) => typeof value === "string" && value.trim()).map(([key, value]) => [key, value.trim()])
  ) as DeckMeta
  return Object.keys(cleaned).length ? cleaned : undefined
}

export function buildDocumentUpdatePayload(deck: SlideDeck, version: number) {
  const title = deck.title.trim()
  if (!title) throw new Error("Sunum başlığı boş bırakılamaz.")
  const slides = deck.slides.map((slide) => {
    const slideTitle = slide.title.trim()
    if (!slideTitle) throw new Error("Slayt başlığı boş bırakılamaz.")
    return canonicalizeSlide({
      ...slide,
      title: slideTitle,
      subtitle: slide.subtitle?.trim() || undefined,
      bullets: slide.bullets.map((bullet) => bullet.trim()).filter(Boolean),
      imagePrompt: slide.imagePrompt.trim(),
      notes: slide.notes?.trim() || undefined,
      speakerNotes: slide.speakerNotes?.trim() || undefined,
      visualBrief: slide.visualBrief?.trim() || undefined,
    })
  })
  return {
    version,
    title,
    ...(deck.subtitle?.trim() ? { subtitle: deck.subtitle.trim() } : {}),
    language: deck.language?.trim() || "tr",
    ...(deck.audience?.trim() ? { audience: deck.audience.trim() } : {}),
    ...(deck.tone?.trim() ? { tone: deck.tone.trim() } : {}),
    aspectRatio: PRESENTATION_ASPECT_RATIO,
    slides,
    themeName: deck.themeName,
    customTheme: deck.customTheme ?? null,
    ...(cleanMeta(deck.meta) ? { meta: cleanMeta(deck.meta) } : {}),
  }
}
