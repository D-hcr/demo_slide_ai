/**
 * Where pictures and text go on a slide so that neither covers the other. Pure
 * geometry in the canonical 0–1 coordinates, shared by the editor, the chat
 * commands and, through the stored boxes, the exports.
 */
import type { PresentationElement, Slide } from "@/types/slide"
import { PRESENTATION_HEIGHT, PRESENTATION_WIDTH } from "@/lib/presentation/canonical"

export type Box = { x: number; y: number; width: number; height: number }

export const SAFE_AREAS = {
  /** Inside the page margins. */
  margin: { x: 0.07, y: 0.08, width: 0.86, height: 0.84 },
  title: { x: 0.07, y: 0.08, width: 0.86, height: 0.16 },
  content: { x: 0.07, y: 0.27, width: 0.86, height: 0.65 },
  /** Kept free for a footer or slide number. */
  footer: { x: 0.07, y: 0.92, width: 0.86, height: 0.06 },
} satisfies Record<string, Box>

export const PICTURE_MIN = { width: 0.08, height: 0.1 }

export type Arrangement = "right" | "left" | "top" | "bottom" | "full"

export const ARRANGEMENTS: Record<Arrangement, { label: string; picture: Box; text: Box }> = {
  right: { label: "Yan yana · görsel sağda", picture: { x: 0.57, y: 0.29, width: 0.36, height: 0.6 }, text: { x: 0.07, y: 0.29, width: 0.48, height: 0.6 } },
  left: { label: "Yan yana · görsel solda", picture: { x: 0.07, y: 0.29, width: 0.36, height: 0.6 }, text: { x: 0.45, y: 0.29, width: 0.48, height: 0.6 } },
  top: { label: "Üstte görsel, altta metin", picture: { x: 0.07, y: 0.27, width: 0.86, height: 0.33 }, text: { x: 0.07, y: 0.63, width: 0.86, height: 0.29 } },
  bottom: { label: "Altta görsel, üstte metin", picture: { x: 0.07, y: 0.59, width: 0.86, height: 0.33 }, text: { x: 0.07, y: 0.27, width: 0.86, height: 0.29 } },
  full: { label: "Tam genişlik görsel", picture: { x: 0, y: 0.59, width: 1, height: 0.41 }, text: { x: 0.07, y: 0.27, width: 0.86, height: 0.29 } },
}

const TEXT_TYPES = new Set<PresentationElement["type"]>(["text", "list", "quote", "stat"])
/** Edges this close only touch. */
const TOUCH = 0.004

const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value))
const round = (value: number) => Math.round(value * 10_000) / 10_000

/** A full-bleed picture or overlay lies behind the text on purpose. */
export const isBackground = (element: Box) => element.width >= 0.99 && element.height >= 0.99

const isShownPicture = (element: PresentationElement) => element.type === "image" && !element.hidden
/** Shown pictures the layout may arrange: the person has not placed them freely. */
const placedPictures = (elements: PresentationElement[]) => elements.filter((element) => isShownPicture(element) && !element.allowOverlap)
/** Text and the cards behind it: what a picture must not cover. */
const isContent = (element: PresentationElement) => !element.hidden && element.type !== "image" && !isBackground(element)

export function overlaps(left: Box, right: Box) {
  return left.x < right.x + right.width - TOUCH && left.x + left.width > right.x + TOUCH
    && left.y < right.y + right.height - TOUCH && left.y + left.height > right.y + TOUCH
}

/** The upright box around an element as it is drawn, rotation included. */
export function rotatedBounds(element: Box & { rotation?: number }): Box {
  if (!element.rotation) return { x: element.x, y: element.y, width: element.width, height: element.height }
  const angle = element.rotation * Math.PI / 180
  const width = element.width * PRESENTATION_WIDTH
  const height = element.height * PRESENTATION_HEIGHT
  const boundsWidth = (Math.abs(width * Math.cos(angle)) + Math.abs(height * Math.sin(angle))) / PRESENTATION_WIDTH
  const boundsHeight = (Math.abs(width * Math.sin(angle)) + Math.abs(height * Math.cos(angle))) / PRESENTATION_HEIGHT
  return {
    x: element.x + (element.width - boundsWidth) / 2,
    y: element.y + (element.height - boundsHeight) / 2,
    width: boundsWidth,
    height: boundsHeight,
  }
}

/** A picture's box within the size limits and, turned or not, inside the canvas. */
export function keepInside<T extends Box & { rotation?: number }>(element: T): T {
  let width = clamp(element.width, PICTURE_MIN.width, 1)
  let height = clamp(element.height, PICTURE_MIN.height, 1)
  const around = rotatedBounds({ ...element, width, height })
  const shrink = Math.min(1, 1 / around.width, 1 / around.height)
  width *= shrink
  height *= shrink
  const bounds = rotatedBounds({ ...element, x: 0, y: 0, width, height })
  // How far the turned picture reaches beyond its own box on each side.
  const beyondX = (bounds.width - width) / 2
  const beyondY = (bounds.height - height) / 2
  return {
    ...element,
    width: round(width),
    height: round(height),
    x: round(clamp(element.x, Math.max(0, beyondX), Math.max(0, Math.min(1 - width, 1 - width - beyondX)))),
    y: round(clamp(element.y, Math.max(0, beyondY), Math.max(0, Math.min(1 - height, 1 - height - beyondY)))),
  }
}

const GUIDES_X = [0, SAFE_AREAS.margin.x, 0.5, SAFE_AREAS.margin.x + SAFE_AREAS.margin.width, 1]
const GUIDES_Y = [0, SAFE_AREAS.margin.y, SAFE_AREAS.content.y, 0.29, 0.5, SAFE_AREAS.footer.y, 1]
const SNAP_DISTANCE = 0.012

/** The nearest shift that puts one of the edges on a guide, or none. */
function shiftTo(edges: number[], guides: number[]) {
  let best = 0
  let distance = SNAP_DISTANCE
  for (const edge of edges) {
    for (const guide of guides) {
      if (Math.abs(guide - edge) < distance) {
        distance = Math.abs(guide - edge)
        best = guide - edge
      }
    }
  }
  return best
}

/** Lines a dragged box up with the margins, the middle and the other elements. */
export function snapBox<T extends Box>(box: T, others: Box[], mode: "move" | "resize"): T {
  const linesX = [...GUIDES_X, ...others.flatMap((item) => [item.x, item.x + item.width])]
  const linesY = [...GUIDES_Y, ...others.flatMap((item) => [item.y, item.y + item.height])]
  if (mode === "resize") {
    return {
      ...box,
      width: round(box.width + shiftTo([box.x + box.width], linesX)),
      height: round(box.height + shiftTo([box.y + box.height], linesY)),
    }
  }
  return {
    ...box,
    x: round(box.x + shiftTo([box.x, box.x + box.width / 2, box.x + box.width], linesX)),
    y: round(box.y + shiftTo([box.y, box.y + box.height / 2, box.y + box.height], linesY)),
  }
}

/** The text and cards a picture covers, unless covering them was chosen. */
export function coveredText(slide: Pick<Slide, "elements">, pictureId: string) {
  const elements = slide.elements ?? []
  const picture = elements.find((element) => element.id === pictureId)
  if (!picture || !isShownPicture(picture) || picture.allowOverlap || isBackground(picture)) return []
  const bounds = rotatedBounds(picture)
  return elements.filter((element) => isContent(element) && overlaps(bounds, element))
}

/** The other pictures this one lies over, unless a free position was chosen for either. */
export function coveredPictures(slide: Pick<Slide, "elements">, pictureId: string) {
  const elements = slide.elements ?? []
  const picture = elements.find((element) => element.id === pictureId)
  if (!picture || !isShownPicture(picture) || picture.allowOverlap) return []
  const bounds = rotatedBounds(picture)
  return placedPictures(elements).filter((element) => element.id !== pictureId && overlaps(bounds, rotatedBounds(element)))
}

export const pictureCollides = (slide: Pick<Slide, "elements">, pictureId: string) =>
  coveredText(slide, pictureId).length > 0 || coveredPictures(slide, pictureId).length > 0

/** Greedy word wrap with an average glyph width; returns the number of lines. */
export function lineCount(text: string, charactersPerLine: number) {
  return text.split("\n").reduce((total, paragraph) => {
    let lines = 1
    let used = 0
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = used ? used + 1 + word.length : word.length
      if (next <= charactersPerLine) used = next
      else {
        if (used) lines += 1
        lines += Math.max(0, Math.ceil(word.length / charactersPerLine) - 1)
        used = word.length % charactersPerLine || word.length
      }
    }
    return total + lines
  }, 0)
}

/** The smallest text that is still comfortable to read from the back of a room. */
const READABLE_SIZE = 18

function textFits(element: PresentationElement) {
  if (!TEXT_TYPES.has(element.type)) return true
  const size = element.sizeLocked && element.fontSize ? element.fontSize : READABLE_SIZE
  const padding = (element.padding ?? 0) * 2
  const width = element.width * PRESENTATION_WIDTH - padding - (element.type === "list" ? 28 : 0)
  const perLine = Math.max(1, Math.floor(width / (size * 0.54)))
  const texts = element.type === "list" ? element.items ?? [] : [element.text ?? ""]
  const lines = texts.reduce((total, text) => total + lineCount(text, perLine), 0)
  return lines * size * 1.2 + Math.max(0, texts.length - 1) * 8 + padding <= element.height * PRESENTATION_HEIGHT + 1
}

const isBody = (element: PresentationElement, title: string) => isContent(element) && element.y >= 0.24 && element.text !== title

/**
 * Moves the content under the title, as one group, into a region. Boxes that are
 * already inside it stay where they are unless `always` is set.
 */
export function fitContent(elements: PresentationElement[], region: Box, title: string, always = false) {
  const body = elements.filter((element) => isBody(element, title))
  if (!body.length) return elements
  const left = Math.min(...body.map((element) => element.x))
  const top = Math.min(...body.map((element) => element.y))
  const width = Math.max(...body.map((element) => element.x + element.width)) - left
  const height = Math.max(...body.map((element) => element.y + element.height)) - top
  const inside = (start: number, size: number, from: number, extent: number) => start >= from - 0.001 && start + size <= from + extent + 0.001
  const keepX = !always && inside(left, width, region.x, region.width)
  // Height only changes when the group does not fit, or is being given its room back.
  const keepY = inside(top, height, region.y, region.height) && (!always || height >= region.height * 0.66)
  if (keepX && keepY) return elements
  const scaleX = keepX ? 1 : region.width / width
  const scaleY = keepY ? 1 : always ? region.height / height : Math.min(1, region.height / height)
  return elements.map((element) => {
    if (!isBody(element, title)) return element
    const x = keepX ? element.x : region.x + (element.x - left) * scaleX
    const y = keepY ? element.y : region.y + (element.y - top) * scaleY
    return {
      ...element,
      x: round(x),
      y: round(y),
      width: round(Math.min(element.width * scaleX, 1 - x)),
      height: round(Math.min(element.height * scaleY, 1 - y)),
    }
  })
}

const picturesClear = (slide: Slide) => (slide.elements ?? []).every((element) => !isShownPicture(element) || !pictureCollides(slide, element.id))
const textsFit = (slide: Slide) => (slide.elements ?? []).every((element) => !isContent(element) || textFits(element))
/** No picture over text or another picture, and the text still readable where it now is. */
const settled = (slide: Slide) => picturesClear(slide) && textsFit(slide)

/** A title lying where pictures now go moves to its own area. */
const liftTitle = (elements: PresentationElement[], title: string, boxes: Box[]) => elements.map((element) =>
  element.type === "text" && element.text === title && !element.hidden && boxes.some((box) => overlaps(element, box))
    ? { ...element, ...SAFE_AREAS.title }
    : element)

/** A cover picture that moves beside the text no longer needs darkening. */
const isShade = (element: PresentationElement) => element.type === "shape" && isBackground(element)

/** Smaller than this, a picture in a grid can no longer be made out. */
const CELL_MIN = { width: 0.14, height: 0.16 }
const GAP = { x: 0.02, y: 0.03 }

/** A region divided between several pictures, or null when they would get too small. */
function gridCells(region: Box, count: number): Box[] | null {
  let best: { columns: number; width: number; height: number; score: number } | null = null
  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns)
    const width = (region.width - GAP.x * (columns - 1)) / columns
    const height = (region.height - GAP.y * (rows - 1)) / rows
    if (width < CELL_MIN.width - 0.0001 || height < CELL_MIN.height - 0.0001) continue
    // How large an ordinary 4:3 picture would be drawn in one cell.
    const score = Math.min(width * PRESENTATION_WIDTH / 4, height * PRESENTATION_HEIGHT / 3)
    if (!best || score > best.score) best = { columns, width, height, score }
  }
  if (!best) return null
  const { columns, width, height } = best
  return Array.from({ length: count }, (_, index) => ({
    x: round(region.x + (index % columns) * (width + GAP.x)),
    y: round(region.y + Math.floor(index / columns) * (height + GAP.y)),
    width: round(width),
    height: round(height),
  }))
}

/** A picture in its cell; a turned one is made small enough to stay inside it. */
function inCell(picture: PresentationElement, cell: Box): Box {
  const bounds = rotatedBounds({ ...picture, ...cell })
  const scale = Math.min(1, cell.width / bounds.width, cell.height / bounds.height)
  const width = cell.width * scale
  const height = cell.height * scale
  return { x: round(cell.x + (cell.width - width) / 2), y: round(cell.y + (cell.height - height) / 2), width: round(width), height: round(height) }
}

/** All placed pictures side by side or one under another in one region, the text beside them. */
function gallery(slide: Slide, region: { picture: Box; text: Box }): Slide | null {
  const elements = slide.elements ?? []
  const pictures = placedPictures(elements)
  const cells = gridCells(region.picture, pictures.length)
  if (!cells) return null
  const boxes = new Map(pictures.map((picture, index) => [picture.id, inCell(picture, cells[index])]))
  // A picture the person placed freely is not to be covered either; a full-slide one lies behind.
  const free = elements.filter((element) => isShownPicture(element) && element.allowOverlap && !isBackground(element))
  if (free.some((element) => [...boxes.values()].some((box) => overlaps(box, rotatedBounds(element))))) return null
  const wasBackground = pictures.some(isBackground)
  let next = elements.map((element) => {
    const box = boxes.get(element.id)
    if (box) return { ...element, ...box }
    return wasBackground && isShade(element) ? { ...element, hidden: true } : element
  })
  next = fitContent(next, region.text, slide.title)
  return { ...slide, elements: liftTitle(next, slide.title, [...boxes.values()]) }
}

/** A grid must cover nothing, and must not make text that was readable unreadable. */
const usableGrid = (grid: Slide | null, before: Slide): grid is Slide =>
  Boolean(grid) && picturesClear(grid!) && (textsFit(grid!) || !textsFit(before))

/** Where to try the grid first: on the side the pictures already are. */
function gallerySides([first]: PresentationElement[]): Arrangement[] {
  if (first && !isBackground(first)) {
    if (first.width >= 0.6) return first.y < 0.45 ? ["top", "bottom", "right", "left"] : ["bottom", "top", "right", "left"]
    if (first.x + first.width / 2 < 0.5) return ["left", "right", "bottom", "top"]
  }
  return ["right", "left", "bottom", "top"]
}

/**
 * Arranges every placed picture so that none covers another or the text, or returns
 * null when there is no such arrangement.
 */
export function arrangeGallery(slide: Slide): Slide | null {
  const elements = slide.elements ?? []
  const regions: Array<{ picture: Box; text: Box }> = gallerySides(placedPictures(elements)).map((side) => ARRANGEMENTS[side])
  // Without text under the title, the pictures may have the whole content area.
  if (!elements.some((element) => isBody(element, slide.title))) {
    const all = { x: SAFE_AREAS.content.x, y: 0.29, width: SAFE_AREAS.content.width, height: 0.6 }
    regions.unshift({ picture: all, text: all })
  }
  for (const region of regions) {
    const grid = gallery(slide, region)
    if (usableGrid(grid, slide)) return grid
  }
  return null
}

/**
 * Puts one picture and the text in the chosen arrangement; other pictures that would
 * be covered share the picture area with it. `fits` says whether that works.
 */
export function arrangePicture(slide: Slide, pictureId: string, arrangement: Arrangement): { slide: Slide; fits: boolean } {
  const elements = slide.elements ?? []
  const picture = elements.find((element) => element.id === pictureId && isShownPicture(element))
  if (!picture) return { slide, fits: false }
  const { picture: box, text } = ARRANGEMENTS[arrangement]
  const placed = { ...picture, ...box, rotation: 0, allowOverlap: undefined }
  let next = elements.map((element) => {
    if (element.id === pictureId) return placed
    return isBackground(picture) && isShade(element) ? { ...element, hidden: true } : element
  })
  next = fitContent(next, text, slide.title)
  const result = { ...slide, elements: liftTitle(next, slide.title, [box]) }
  if (settled(result)) return { slide: result, fits: true }
  const joined = { ...slide, elements: elements.map((element) => element.id === pictureId ? { ...element, allowOverlap: undefined } : element) }
  if (placedPictures(joined.elements).length > 1) {
    const grid = gallery(joined, ARRANGEMENTS[arrangement])
    if (usableGrid(grid, slide)) return { slide: grid, fits: true }
  }
  return { slide: result, fits: false }
}

/** The first arrangement in which everything fits, or null. */
export function autoArrange(slide: Slide, pictureId: string): Slide | null {
  for (const arrangement of ["right", "bottom", "top"] as const) {
    const result = arrangePicture(slide, pictureId, arrangement)
    if (result.fits) return result.slide
  }
  return null
}

/** Moves the text away from a picture that stays put, or null when there is no room for it. */
export function reflowAroundPicture(slide: Slide, pictureId: string): Slide | null {
  const picture = slide.elements?.find((element) => element.id === pictureId)
  if (!picture) return null
  const around = rotatedBounds(picture)
  const gap = 0.02
  const { content, margin } = SAFE_AREAS
  const right = margin.x + margin.width
  const bottom = content.y + content.height
  const regions = [
    { x: margin.x, y: 0.29, width: around.x - gap - margin.x, height: 0.6 },
    { x: around.x + around.width + gap, y: 0.29, width: right - (around.x + around.width + gap), height: 0.6 },
    { x: margin.x, y: content.y, width: margin.width, height: around.y - gap - content.y },
    { x: margin.x, y: around.y + around.height + gap, width: margin.width, height: bottom - (around.y + around.height + gap) },
  ].filter((region) => region.width >= 0.28 && region.height >= 0.18)
    .sort((left, right) => right.width * right.height - left.width * left.height)
  for (const region of regions) {
    const result = { ...slide, elements: fitContent(slide.elements ?? [], region, slide.title) }
    if (settled(result)) return result
  }
  return null
}

const FREE_SIZES = [{ width: 0.36, height: 0.6 }, { width: 0.36, height: 0.3 }, { width: 0.28, height: 0.28 }, { width: 0.22, height: 0.2 }]

/** Room that neither text nor a picture uses, searched from the right. */
export function freeSlot(elements: PresentationElement[], sizes = FREE_SIZES): Box | null {
  const taken = elements.flatMap((element) => isContent(element) ? [element]
    : isShownPicture(element) ? [rotatedBounds(element)] : [])
  const { content } = SAFE_AREAS
  for (const size of sizes) {
    for (let x = content.x + content.width - size.width; x >= content.x - 0.001; x -= 0.02) {
      for (let y = 0.29; y + size.height <= content.y + content.height + 0.001; y += 0.02) {
        const box = { x: round(x), y: round(y), ...size }
        if (!taken.some((other) => overlaps(box, other))) return box
      }
    }
  }
  return null
}

/**
 * A slide on which the given picture covers nothing: text moves first, then the
 * picture into free room, then all pictures into a grid. Null when none of that works.
 */
export function settlePicture(slide: Slide, pictureId: string): Slide | null {
  if (!pictureCollides(slide, pictureId)) return slide
  const reflowed = reflowAroundPicture(slide, pictureId)
  if (reflowed) return reflowed
  const elements = slide.elements ?? []
  const others = elements.filter((element) => element.id !== pictureId)
  if (!placedPictures(others).length) return autoArrange(slide, pictureId)
  const slot = freeSlot(others)
  if (slot) {
    const moved = { ...slide, elements: elements.map((element) => element.id === pictureId ? { ...element, ...slot } : element) }
    if (!pictureCollides(moved, pictureId)) return moved
  }
  return arrangeGallery(slide)
}
