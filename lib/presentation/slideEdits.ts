/** Pure slide edits shared by the canvas, the editor view and chat commands. */
import type { ImageSource, PresentationElement, Slide, SlideLayout } from "@/types/slide"
import { buildDefaultElements, canonicalizeSlide, findTitleElement, setSlideTitle } from "@/lib/presentation/canonical"
import { assetIdFrom } from "@/lib/knowledge/shared"
import { LIMITS } from "@/server/validation/limits"
import {
  ARRANGEMENTS,
  arrangeGallery,
  arrangePicture,
  coveredPictures,
  settlePicture,
  autoArrange,
  fitContent,
  freeSlot,
  isBackground,
  keepInside,
  overlaps,
  pictureCollides,
  reflowAroundPicture,
  type Box,
} from "@/lib/presentation/pictureLayout"

const TEXT_TYPES = new Set<PresentationElement["type"]>(["text", "list", "quote", "stat"])

export function isInlineEditable(element: Pick<PresentationElement, "type">) {
  return TEXT_TYPES.has(element.type)
}

/** Lists and quotes are edited one bullet per line; every other text is a single field. */
export function isMultilineElement(element: Pick<PresentationElement, "type">) {
  return element.type === "list" || element.type === "quote"
}

export function inlineEditValue(element: PresentationElement) {
  return element.type === "list" ? (element.items ?? []).join("\n") : element.text ?? ""
}

function bulletLines(value: string) {
  return value
    .split("\n")
    .map((line) => line.replace(/^\s*[•\-–]\s+/, "").trim().slice(0, LIMITS.bulletCharacters))
    .filter(Boolean)
    .slice(0, LIMITS.bulletCount)
}

/**
 * Applies text typed directly on the slide and keeps the slide fields in step with the
 * element. Only that element changes. Returns the same object when nothing changes.
 */
export function applyInlineText(slide: Slide, elementId: string, value: string): Slide {
  const elements = slide.elements ?? []
  const element = elements.find((item) => item.id === elementId)
  if (!element || !isInlineEditable(element) || value === inlineEditValue(element)) return slide
  const replace = (patch: Partial<PresentationElement>) =>
    elements.map((item) => item.id === elementId ? { ...item, ...patch } : item)
  // Enter starts a new line in a text box; only the line breaks are tidied.
  const single = value.replace(/[ \t]*\n[ \t]*/g, "\n").replace(/\n{3,}/g, "\n\n").trim()

  if (element.id === findTitleElement(slide)?.id) {
    // A slide always keeps a title.
    return single ? setSlideTitle(slide, single.slice(0, LIMITS.slideTitleCharacters)) : slide
  }

  if (element.type === "list") {
    const next = replace({ items: bulletLines(value) })
    return {
      ...slide,
      elements: next,
      bullets: next.filter((item) => item.type === "list").flatMap((item) => item.items ?? []),
    }
  }

  if (slide.subtitle && element.text === slide.subtitle) {
    const subtitle = single.slice(0, LIMITS.slideSubtitleCharacters)
    return { ...slide, subtitle: subtitle || undefined, elements: replace({ text: subtitle }) }
  }

  if (element.type === "quote") {
    const bullets = bulletLines(value)
    return bullets.length ? { ...slide, bullets, elements: replace({ text: bullets.join("\n") }) } : slide
  }

  const position = slide.bullets.indexOf(element.text ?? "")
  if (position >= 0) {
    // A card or figure is one bullet; emptying it would leave a blank box behind.
    const bullet = single.slice(0, LIMITS.bulletCharacters)
    if (!bullet) return slide
    return {
      ...slide,
      bullets: slide.bullets.map((item, index) => index === position ? bullet : item),
      elements: replace({ text: bullet }),
    }
  }

  return { ...slide, elements: replace({ text: value.trim().slice(0, LIMITS.elementTextCharacters) }) }
}

// ---- Pictures --------------------------------------------------------------
// A removed picture stays as a hidden element without an address, so that its
// place can be generated again. A hidden one keeps its address and can come back.

const isPicture = (element: PresentationElement) => element.type === "image"
const isRemoved = (element: PresentationElement) => isPicture(element) && Boolean(element.hidden) && !element.imageUrl
const visiblePictures = (elements: PresentationElement[]) => elements.filter((element) => isPicture(element) && !element.hidden)

/** The slide's own picture fields follow the first picture that is shown. */
function withPrimaryPicture(slide: Slide, elements: PresentationElement[]): Slide {
  const primary = visiblePictures(elements).find((element) => element.imageUrl) ?? visiblePictures(elements)[0]
  return { ...slide, elements, imageUrl: primary?.imageUrl, imagePrompt: primary?.imagePrompt ?? "" }
}

/** Where a picture came from, also for slides saved before this was recorded. */
export function imageSourceOf(element: Pick<PresentationElement, "imageUrl" | "imageSource">): ImageSource["type"] {
  if (!element.imageUrl) return "fallback"
  if (element.imageSource) return element.imageSource.type
  return assetIdFrom(element.imageUrl) ? "user-uploaded" : "generated"
}

/** Pictures taken from a document are named after the page they were on. */
export function assetImageSource(fileName: string): ImageSource {
  const found = / - (sayfa|slayt) (\d+)\.(?:png|jpg|webp)$/i.exec(fileName)
  if (!found) return { type: "user-uploaded" }
  return {
    type: "extracted-from-document",
    ...(found[1].toLowerCase() === "sayfa" ? { page: Number(found[2]) } : { slide: Number(found[2]) }),
  }
}

/** Gives a picture's room back to the text once no picture is shown any more. */
function widenText(elements: PresentationElement[], title: string) {
  if (visiblePictures(elements).length) return elements
  return fitContent(elements, { x: 0.07, y: 0.29, width: 0.86, height: 0.6 }, title, true)
}

function takePictureAway(slide: Slide, elementId: string | undefined, change: Partial<PresentationElement>) {
  const targets = visiblePictures(slide.elements ?? []).filter((element) => !elementId || element.id === elementId)
  if (!targets.length) return null
  const ids = new Set(targets.map((element) => element.id))
  // Full-bleed pictures sit behind the text; only a picture beside it frees space.
  const sideBySide = targets.some((element) => !isBackground(element))
  const elements = (slide.elements ?? []).map((element) => ids.has(element.id) ? { ...element, ...change, hidden: true } : element)
  return withPrimaryPicture(slide, sideBySide ? widenText(elements, slide.title) : elements)
}

/**
 * Removes the picture (or every picture) of a slide and gives the text its room.
 * Returns null when there is no picture to remove.
 */
export function removeSlideImage(slide: Slide, elementId?: string): Slide | null {
  return takePictureAway(slide, elementId, { imageUrl: undefined, imagePrompt: "", imageFallback: true, imageSource: undefined })
}

/** Takes a picture off the slide but keeps it, so it can be shown again. */
export function hideSlidePicture(slide: Slide, elementId: string): Slide | null {
  return takePictureAway(slide, elementId, {})
}

/**
 * Shows a hidden picture again. Null when it would have to cover something; with
 * `free` it then comes back in a free position, which the person must have chosen.
 */
export function showSlidePicture(slide: Slide, elementId: string, free = false): Slide | null {
  const target = slide.elements?.find((element) => element.id === elementId && isPicture(element) && element.hidden)
  if (!target) return null
  const shown = { ...slide, elements: (slide.elements ?? []).map((element) => element.id === elementId ? { ...element, hidden: false } : element) }
  // The text gave up this room while the picture was away; it moves over again.
  const settled = settlePicture(shown, elementId)
  if (!settled && !free) return null
  return withPrimaryPicture(slide, (settled ?? { ...shown, elements: freed(shown.elements, elementId) }).elements!)
}

export type LayerMove = "front" | "back" | "forward" | "backward"

/**
 * Changes the stacking order of one picture. "forward" and "backward" pass the next
 * element it actually overlaps, so every press is visible.
 */
export function movePictureLayer(slide: Slide, elementId: string, move: LayerMove): Slide {
  const elements = slide.elements ?? []
  const target = elements.find((element) => element.id === elementId && !element.hidden)
  if (!target) return slide
  const order = elements.filter((element) => !element.hidden).sort((left, right) => left.zIndex - right.zIndex)
  const from = order.indexOf(target)
  let to = move === "front" ? order.length - 1 : 0
  if (move === "forward" || move === "backward") {
    const step = move === "forward" ? 1 : -1
    to = from + step
    while (order[to] && !overlaps(order[to], target)) to += step
    if (!order[to]) return slide
  }
  order.splice(from, 1)
  order.splice(to, 0, target)
  const levels = new Map(order.map((element, index) => [element.id, Math.min(100, index + 1)]))
  return { ...slide, elements: elements.map((element) => ({ ...element, zIndex: levels.get(element.id) ?? element.zIndex })) }
}

/** The picture made smaller about its middle until it covers nothing, or null. */
function shrunkClear(slide: Slide, elementId: string): Slide | null {
  for (let scale = 0.95; scale >= 0.5; scale -= 0.05) {
    const next = {
      ...slide,
      elements: slide.elements?.map((element) => element.id === elementId ? keepInside({
        ...element,
        width: element.width * scale,
        height: element.height * scale,
        x: element.x + element.width * (1 - scale) / 2,
        y: element.y + element.height * (1 - scale) / 2,
      }) : element),
    }
    if (!pictureCollides(next, elementId)) return next
  }
  return null
}

/**
 * A rotation that keeps the picture off text and other pictures: the text moves over,
 * or the picture gets a little smaller. Null when neither is enough.
 */
export function rotateClear(slide: Slide, elementId: string, degrees: number): Slide | null {
  const turned = rotatePicture(slide, elementId, degrees)
  if (pictureCollides(slide, elementId) || !pictureCollides(turned, elementId)) return turned
  return reflowAroundPicture(turned, elementId) ?? shrunkClear(turned, elementId)
}

/** Turns a picture by some degrees, or upright again with 0; it stays on the canvas. */
export function rotatePicture(slide: Slide, elementId: string, degrees: number): Slide {
  return {
    ...slide,
    elements: slide.elements?.map((element) => {
      if (element.id !== elementId || !isPicture(element)) return element
      const turned = degrees ? ((element.rotation + degrees + 540) % 360) - 180 : 0
      return keepInside({ ...element, rotation: turned })
    }),
  }
}

const freed = (elements: PresentationElement[], id: string) => elements.map((element) => element.id === id ? { ...element, allowOverlap: true } : element)

/**
 * A second copy of a picture, in free room or in a grid with the others. Null when
 * the slide is full; with `free` the copy then lies over the original.
 */
export function duplicatePicture(slide: Slide, elementId: string, id: string, free = false): Slide | null {
  const elements = slide.elements ?? []
  const source = elements.find((element) => element.id === elementId && isPicture(element) && !element.hidden)
  if (!source || elements.length >= LIMITS.elementCount) return null
  const copy = { ...source, id, zIndex: topOf(elements), allowOverlap: undefined }
  const at = (box: Box) => ({ ...slide, elements: [...elements, { ...copy, ...box }] })
  const slot = freeSlot(elements)
  if (slot && !pictureCollides(at(slot), id)) return at(slot)
  const offset = keepInside({ ...copy, x: source.x + 0.03, y: source.y + 0.03, width: source.width * 0.85, height: source.height * 0.85 })
  const grid = arrangeGallery(at(offset))
  if (grid) return grid
  return free ? { ...slide, elements: [...elements, { ...offset, allowOverlap: true }] } : null
}

/**
 * Brings back a removed picture's place before a new one is generated: the picture and
 * the lists that had widened into its area return to the layout's own geometry.
 */
export function restoreSlideImageArea(slide: Slide): Slide {
  const elements = slide.elements ?? []
  if (visiblePictures(elements).length || !elements.some(isRemoved)) return slide
  const defaults = buildDefaultElements(slide)
  const boxes = (type: PresentationElement["type"]) => defaults
    .filter((element) => element.type === type)
    .map(({ x, y, width, height }) => ({ x, y, width, height }))
  const lists = boxes("list")
  const images = boxes("image")
  let list = 0
  let image = 0
  return {
    ...slide,
    elements: elements.map((element) => {
      if (element.type === "list") return { ...element, ...lists[list++] }
      if (element.type !== "image") return element
      const box = images[image++]
      return isRemoved(element) ? { ...element, ...box, hidden: false, imageFallback: false } : element
    }),
  }
}

const pictureFields = (url: string, altText: string, source: ImageSource) => ({
  imageUrl: url,
  imagePrompt: "",
  imageFallback: false,
  imageSource: source,
  altText: altText.slice(0, LIMITS.altTextCharacters),
})

const topOf = (elements: PresentationElement[]) => Math.min(100, Math.max(0, ...elements.map((element) => element.zIndex)) + 1)

/**
 * A slide with a long list as two: the first half stays, the rest moves to a text
 * slide after it. Returns null when there is nothing sensible to divide.
 */
function splitSlide(slide: Slide, continuationId: string): [Slide, Slide] | null {
  const lists = (slide.elements ?? []).filter((element) => element.type === "list" && !element.hidden)
  if (lists.length !== 1 || (lists[0].items?.length ?? 0) < 4) return null
  const items = lists[0].items!
  const half = Math.ceil(items.length / 2)
  const first = {
    ...slide,
    bullets: items.slice(0, half),
    elements: slide.elements!.map((element) => element.id === lists[0].id ? { ...element, items: items.slice(0, half) } : element),
  }
  const second = canonicalizeSlide({
    id: continuationId,
    type: "content",
    layout: "summary",
    title: `${slide.title} (devam)`.slice(0, LIMITS.slideTitleCharacters),
    bullets: items.slice(half),
    imagePrompt: "",
    ...(slide.sources ? { sources: slide.sources } : {}),
  })
  return [first, second]
}

/**
 * Adds the picture element where it covers neither text nor another picture.
 * `fits` is false when the text had no room, or when no such place exists.
 */
function placePicture(slide: Slide, picture: PresentationElement): { slide: Slide; fits: boolean } {
  const elements = slide.elements ?? []
  const shown = visiblePictures(elements)
  const at = (box: Box) => ({ ...slide, elements: [...elements, { ...picture, ...box }] })
  const column = at(ARRANGEMENTS.right.picture)
  if (!shown.length) {
    // The first picture takes the right side; a free column needs no reflow.
    if (!pictureCollides(column, picture.id)) return { slide: column, fits: true }
    const arranged = autoArrange(column, picture.id)
    return arranged ? { slide: arranged, fits: true } : { slide: arrangePicture(column, picture.id, "bottom").slide, fits: false }
  }
  const free = freeSlot(elements)
  if (free) return { slide: at(free), fits: true }
  const grid = arrangeGallery(column)
  if (grid) return { slide: grid, fits: true }
  // No room: over the lower right of an earlier picture, for the person to allow or refuse.
  const beside = shown.filter((element) => !isBackground(element))
  const under = beside[0] ?? ARRANGEMENTS.right.picture
  const step = beside.length % 4
  const width = under.width * 0.75
  const height = under.height * 0.7
  return { slide: at(keepInside({ x: under.x + under.width - width - step * 0.02, y: under.y + under.height - height - step * 0.03, width, height })), fits: false }
}

/**
 * Adds a picture to the slide without removing any picture already on it: into an
 * empty picture area when there is one, otherwise where it covers nothing, moving
 * the pictures into a grid if needed. With `continuationId`, a slide too full for
 * both is divided and the second half is returned for the caller to insert after
 * it. `overlapping` means there was no clear place: the returned slide has the
 * picture in a free position and may only be used if the person agrees to that.
 * Returns null when the slide cannot hold another element.
 */
export function addSlidePicture(
  slide: Slide,
  url: string,
  altText: string,
  id: string,
  source: ImageSource = { type: "user-uploaded" },
  continuationId?: string,
): { slide: Slide; continuation?: Slide; overlapping?: true } | null {
  const restored = restoreSlideImageArea(slide)
  const elements = restored.elements ?? []
  const fields = pictureFields(url, altText, source)
  const empty = visiblePictures(elements).find((element) => !element.imageUrl)
  let result: { slide: Slide; fits: boolean }
  if (empty) {
    const filled = { ...restored, elements: elements.map((element) => element.id === empty.id ? { ...element, ...fields, crop: undefined } : element) }
    const arranged = settlePicture(filled, empty.id)
    result = { slide: arranged ?? filled, fits: Boolean(arranged) }
  } else {
    if (elements.length >= LIMITS.elementCount) return null
    result = placePicture(restored, {
      id,
      type: "image",
      ...fields,
      ...ARRANGEMENTS.right.picture,
      rotation: 0,
      zIndex: topOf(elements),
      opacity: 1,
      hidden: false,
    })
  }
  if (!result.fits && continuationId) {
    const halves = splitSlide(restored, continuationId)
    const first = halves && addSlidePicture(halves[0], url, altText, id, source)
    if (first && !first.overlapping) return { slide: first.slide, continuation: halves[1] }
  }
  const pictureId = empty?.id ?? id
  const overlapping = pictureCollides(result.slide, pictureId)
  const placed = overlapping ? freed(result.slide.elements!, pictureId) : result.slide.elements!
  return { slide: withPrimaryPicture(result.slide, placed), ...(overlapping ? { overlapping: true as const } : {}) }
}

/** The same, for callers that keep the number of slides as it is and cannot ask: never over anything. */
export function setSlideImage(slide: Slide, url: string, altText: string, id: string, source: ImageSource = { type: "user-uploaded" }): Slide | null {
  const result = addSlidePicture(slide, url, altText, id, source)
  return result && !result.overlapping ? result.slide : null
}

/** The shown picture that is the person's own file, uploaded or taken from their document. */
export function ownPictureOf(slide: Pick<Slide, "elements">) {
  return visiblePictures(slide.elements ?? []).find((element) => element.imageUrl && ["user-uploaded", "extracted-from-document"].includes(imageSourceOf(element)))
}

/** Puts another picture into one picture element; its box and layer stay. */
export function replaceSlidePicture(slide: Slide, elementId: string, url: string, altText: string, source: ImageSource = { type: "user-uploaded" }): Slide | null {
  if (!slide.elements?.some((element) => element.id === elementId && isPicture(element))) return null
  return withPrimaryPicture(slide, slide.elements.map((element) => element.id === elementId
    ? { ...element, ...pictureFields(url, altText, source), crop: undefined, hidden: false }
    : element))
}

/** Asked before a picture is put where it would cover something. */
export const FREE_POSITION_QUESTION = "Bu slaytta görseli üst üste bindirmeden koyacak yer yok. “Serbest konum”da, diğer içeriğin üstüne yerleştirilsin mi?"

/** True when a picture that was already on the slide is now somewhere else. */
export function movedPictures(before: Pick<Slide, "elements">, after: Pick<Slide, "elements">) {
  const now = new Map((after.elements ?? []).map((element) => [element.id, element]))
  return visiblePictures(before.elements ?? []).some((element) => {
    const next = now.get(element.id)
    return element.imageUrl && next && (next.x !== element.x || next.y !== element.y || next.width !== element.width || next.height !== element.height)
  })
}

export const REPLACE_OWN_PICTURE = "Bu slayttaki görsel sizin eklediğiniz dosya. AI görseliyle değiştirilsin mi? Geri al (↩) ile eskisine dönebilirsiniz."

/** The picture an AI one would take the place of: the selected one, else the first shown. */
function replacedPicture(slide: Pick<Slide, "elements">, selectedId?: string) {
  const shown = visiblePictures(slide.elements ?? []).filter((element) => element.imageUrl)
  return shown.find((element) => element.id === selectedId) ?? shown[0]
}

/** An AI picture only takes the place of the person's own file after they agree. */
export function mayReplacePicture(slide: Pick<Slide, "elements">, ask: (question: string) => boolean, selectedId?: string) {
  const target = replacedPicture(slide, selectedId)
  return !target || !ownPictureOf({ elements: [target] }) || ask(REPLACE_OWN_PICTURE)
}

/** Swaps the slide's picture for a generated one, or adds it when there is none. */
export function putGeneratedPicture(slide: Slide, url: string, prompt: string, id: string, selectedId?: string): Slide | null {
  const current = replacedPicture(slide, selectedId)
  const next = current
    // The old file's name says nothing about the new picture.
    ? replaceSlidePicture(slide, current.id, url, slide.title, { type: "generated" })
    : setSlideImage(slide, url, slide.title, id, { type: "generated" })
  if (!next) return null
  const target = current?.id ?? next.elements!.find((element) => element.imageUrl === url)?.id
  return withPrimaryPicture(next, next.elements!.map((element) => element.id === target ? { ...element, imagePrompt: prompt } : element))
}

/** A new layout keeps every picture the slide has, shown or hidden. */
export function changeSlideLayout(slide: Slide, layout: SlideLayout, idFactory?: () => string): Slide {
  const kept = (slide.elements ?? []).filter((element) => isPicture(element) && element.imageUrl)
  const rebuilt = canonicalizeSlide({ ...slide, layout, elements: undefined }, idFactory)
  if (!kept.length) return rebuilt
  const [primary, ...others] = [...kept].sort((left, right) => Number(Boolean(left.hidden)) - Number(Boolean(right.hidden)))
  let elements = rebuilt.elements ?? []
  const slot = primary.hidden ? undefined : elements.find(isPicture)
  if (slot) {
    elements = elements.map((element) => element.id === slot.id
      ? { ...primary, x: slot.x, y: slot.y, width: slot.width, height: slot.height, zIndex: slot.zIndex }
      : element)
  } else {
    elements = [...elements.filter((element) => !isPicture(element)), primary.hidden ? primary : { ...primary, ...ARRANGEMENTS.right.picture }]
    if (!primary.hidden) elements = arrangePicture({ ...rebuilt, elements }, primary.id, "right").slide.elements!
  }
  const result = withPrimaryPicture(rebuilt, [...elements, ...others].slice(0, LIMITS.elementCount))
  const shown = visiblePictures(result.elements!)
  if (shown.every((element) => !pictureCollides(result, element.id))) return result
  const grid = arrangeGallery(result)
  if (grid) return grid
  // Better the old layout than pictures silently lying over each other.
  return shown.some((element) => coveredPictures(result, element.id).length) ? slide : result
}

/** Adds an empty-purpose text box above everything else without touching existing elements. */
export function addTextBox(slide: Slide, id: string, text = "Yeni metin"): Slide | null {
  const elements = slide.elements ?? []
  if (elements.length >= LIMITS.elementCount) return null
  // Each further box starts a little higher so it does not hide the previous one.
  const step = elements.filter((element) => element.type === "text").length % 4
  return {
    ...slide,
    elements: [...elements, {
      id,
      type: "text",
      text: text.slice(0, LIMITS.elementTextCharacters),
      x: 0.06,
      y: 0.84 - step * 0.04,
      width: 0.45,
      height: 0.1,
      rotation: 0,
      zIndex: Math.min(100, Math.max(0, ...elements.map((element) => element.zIndex)) + 1),
      fontSize: 22,
      opacity: 1,
      hidden: false,
    }],
  }
}
