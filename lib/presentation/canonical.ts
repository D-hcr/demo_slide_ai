import type {
  DeckMeta,
  PresentationElement,
  Slide,
  SlideDeck,
  SlideLayout,
} from "@/types/slide"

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
    fontFamily: "Inter",
    fontSize: args.fontSize,
    fontWeight: args.fontWeight ?? 500,
    lineHeight: 1.12,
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
    fontFamily: "Inter",
    fontSize: 26,
    fontWeight: 450,
    lineHeight: 1.3,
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
    radius: 22,
  }
}

export function buildDefaultElements(slide: Slide, idFactory?: IdFactory): PresentationElement[] {
  let index = 0
  const nextId = (role: string) => idFactory?.() ?? `${slide.id}:${role}:${++index}`
  const layout = legacyLayout(slide.layout)
  const title = slide.title || "Başlıksız"
  const subtitle = slide.subtitle || ""
  const bullets = (slide.bullets ?? []).filter((item) => item.trim())

  if (layout === "title-cover" || layout === "section-divider") {
    return [
      imageElement(nextId("image"), slide, { x: 0, y: 0, width: 1, height: 1 }, 0),
      {
        ...elementBase(nextId("overlay"), "shape", { x: 0, y: 0, width: 1, height: 1 }, 1),
        backgroundColor: "rgba(3,7,18,0.58)",
      },
      textElement({
        id: nextId("title"),
        text: title,
        box: { x: 0.08, y: 0.28, width: 0.72, height: 0.2 },
        fontSize: 58,
        fontWeight: 800,
        zIndex: 3,
      }),
      ...(subtitle ? [textElement({
        id: nextId("subtitle"),
        text: subtitle,
        box: { x: 0.08, y: 0.52, width: 0.62, height: 0.12 },
        fontSize: 28,
        zIndex: 3,
      })] : []),
    ].map((element) => ({ ...element, color: element.type === "text" ? "#ffffff" : element.color }))
  }

  if (layout === "full-image") {
    return [
      imageElement(nextId("image"), slide, { x: 0, y: 0, width: 1, height: 1 }, 0),
      {
        ...elementBase(nextId("overlay"), "shape", { x: 0, y: 0, width: 1, height: 1 }, 1),
        backgroundColor: "rgba(3,7,18,0.52)",
      },
      { ...textElement({ id: nextId("title"), text: title, box: { x: 0.07, y: 0.13, width: 0.72, height: 0.18 }, fontSize: 52, fontWeight: 800, zIndex: 3 }), color: "#ffffff" },
      { ...listElement(nextId("list"), bullets, { x: 0.08, y: 0.38, width: 0.54, height: 0.42 }), color: "#ffffff", zIndex: 3 },
    ]
  }

  const titleElement = textElement({
    id: nextId("title"),
    text: title,
    box: { x: 0.07, y: 0.07, width: 0.86, height: 0.14 },
    fontSize: 48,
    fontWeight: 800,
  })

  if (["agenda", "summary", "questions-closing"].includes(layout)) {
    return [
      titleElement,
      listElement(nextId("list"), bullets, { x: 0.12, y: 0.28, width: 0.76, height: 0.58 }),
    ]
  }

  if (layout === "comparison") {
    const midpoint = Math.max(1, Math.ceil(bullets.length / 2))
    return [
      titleElement,
      { ...elementBase(nextId("left-card"), "shape", { x: 0.07, y: 0.27, width: 0.4, height: 0.58 }, 0), backgroundColor: "#dbeafe", radius: 22 },
      { ...elementBase(nextId("right-card"), "shape", { x: 0.53, y: 0.27, width: 0.4, height: 0.58 }, 0), backgroundColor: "#ffedd5", radius: 22 },
      listElement(nextId("left-list"), bullets.slice(0, midpoint), { x: 0.1, y: 0.32, width: 0.34, height: 0.48 }),
      listElement(nextId("right-list"), bullets.slice(midpoint), { x: 0.56, y: 0.32, width: 0.34, height: 0.48 }),
    ]
  }

  if (["timeline", "process", "cards-grid"].includes(layout)) {
    const items = bullets.slice(0, 5)
    const count = Math.max(1, items.length)
    const cardWidth = Math.min(0.25, 0.82 / count)
    const gap = count > 1 ? (0.84 - cardWidth * count) / (count - 1) : 0
    return [
      titleElement,
      ...items.flatMap((item, itemIndex) => {
        const x = 0.08 + itemIndex * (cardWidth + gap)
        return [
          { ...elementBase(nextId(`card-${itemIndex}`), "shape", { x, y: 0.31, width: cardWidth, height: 0.43 }, 0), backgroundColor: itemIndex % 2 ? "#f1f5f9" : "#e0f2fe", radius: 18 },
          textElement({ id: nextId(`step-${itemIndex}`), text: item, box: { x: x + 0.02, y: 0.36, width: cardWidth - 0.04, height: 0.33 }, fontSize: 22, fontWeight: 600 }),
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
          box: { x: 0.09 + (itemIndex % 2) * 0.46, y: 0.29 + Math.floor(itemIndex / 2) * 0.28, width: 0.36, height: 0.2 },
          fontSize: 30,
          fontWeight: 800,
          alignment: "center",
        }),
        type: "stat" as const,
        backgroundColor: itemIndex % 2 ? "#ffedd5" : "#dbeafe",
        radius: 20,
        padding: 18,
      })),
    ]
  }

  if (layout === "quote-fact") {
    return [
      titleElement,
      {
        ...textElement({ id: nextId("quote"), text: bullets.join("\n"), box: { x: 0.14, y: 0.3, width: 0.72, height: 0.4 }, fontSize: 34, fontWeight: 600, alignment: "center" }),
        type: "quote" as const,
        backgroundColor: "#f1f5f9",
        radius: 24,
        padding: 28,
      },
    ]
  }

  const imageFirst = layout === "image-text"
  const textX = imageFirst ? 0.55 : 0.07
  const imageX = imageFirst ? 0.06 : 0.57
  const elements: PresentationElement[] = [
    titleElement,
    listElement(nextId("list"), bullets, { x: textX, y: 0.27, width: 0.38, height: 0.58 }),
    imageElement(nextId("image"), slide, { x: imageX, y: 0.27, width: 0.37, height: 0.58 }),
  ]

  return elements
}

export function canonicalizeSlide(slide: Slide, idFactory?: IdFactory): Slide {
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

export function synchronizeSlideElements(previous: Slide, updated: Slide): Slide {
  let titleUpdated = false
  return canonicalizeSlide({
    ...updated,
    elements: (previous.elements ?? []).map((element) => {
      if (element.type === "list") return { ...element, items: updated.bullets }
      if (element.type === "image") {
        return {
          ...element,
          imagePrompt: updated.imagePrompt,
          ...(updated.imageUrl ? { imageUrl: updated.imageUrl } : { imageUrl: undefined }),
          altText: element.altText || updated.visualBrief || updated.title,
        }
      }
      if (element.type === "text" && !titleUpdated && element.text === previous.title) {
        titleUpdated = true
        return { ...element, text: updated.title }
      }
      return element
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
    ...(cleanMeta(deck.meta) ? { meta: cleanMeta(deck.meta) } : {}),
  }
}
