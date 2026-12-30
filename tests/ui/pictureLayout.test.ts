/** Where pictures and text go: no covering, no leaving the slide, nothing lost. */
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import PdfWorkerBadge from "../../components/export/PdfWorkerBadge"
import { pdfPollInterval } from "../../components/export/usePdfWorkerStatus"
import ImageTools from "../../components/slides/ImageTools"
import SlideToolbar from "../../components/slides/SlideToolbar"
import { canonicalizeSlide } from "../../lib/presentation/canonical"
import { ARRANGEMENTS, arrangePicture, coveredPictures, coveredText, keepInside, PICTURE_MIN, reflowAroundPicture, rotatedBounds, settlePicture, snapBox, type Arrangement } from "../../lib/presentation/pictureLayout"
import { addSlidePicture, changeSlideLayout, duplicatePicture, hideSlidePicture, mayReplacePicture, movePictureLayer, putGeneratedPicture, removeSlideImage, rotateClear, rotatePicture, setSlideImage, showSlidePicture } from "../../lib/presentation/slideEdits"
import { resolveSlideVisuals } from "../../lib/presentation/theming"
import { getThemeByName } from "../../lib/slideThemes"
import type { PresentationElement, Slide, SlideLayout } from "../../types/slide"

const MINE = "/api/assets/22222222-2222-4222-8222-222222222222"
const OTHER = "/api/assets/33333333-3333-4333-8333-333333333333"
const AI = "https://image.pollinations.ai/prompt/test"
const theme = getThemeByName("Modern")

const slide = (layout: SlideLayout = "text-image", patch: Partial<Slide> = {}) => canonicalizeSlide({
  id: "s", title: "Bellek Yönetimi", layout,
  bullets: ["Sayfa önbelleği blokları bellekte tutar", "Değiştirilen sayfalar diske yazılır", "Takas alanı diskte yer kullanır"],
  imagePrompt: "", ...patch,
})
const pictures = (value: Slide) => value.elements!.filter((element) => element.type === "image" && !element.hidden)
const covered = (value: Slide) => pictures(value).flatMap((element) => coveredText(value, element.id))
const stacked = (value: Slide) => pictures(value).flatMap((element) => coveredPictures(value, element.id))
const inside = (element: PresentationElement) => {
  const box = rotatedBounds(element)
  return box.x >= -0.001 && box.y >= -0.001 && box.x + box.width <= 1.001 && box.y + box.height <= 1.001
}

describe("adding a picture", () => {
  it.each(["text-image", "image-text", "agenda", "summary", "comparison", "timeline", "process", "statistics", "cards-grid", "quote-fact", "title-cover", "full-image"] as SlideLayout[])("covers no text on a %s slide", (layout) => {
    const added = setSlideImage(slide(layout), MINE, "foto.png", "mine")!
    expect(pictures(added).some((element) => element.imageUrl === MINE)).toBe(true)
    expect(covered(added)).toEqual([])
    expect(added.elements!.every((element) => element.hidden || inside(element))).toBe(true)
  })

  it("puts a second picture into free room and leaves the first where it was", () => {
    const first = setSlideImage(slide("title-cover", { bullets: [] }), MINE, "bir.png", "one")!
    const second = setSlideImage(first, OTHER, "iki.png", "two")!
    expect(pictures(second).find((element) => element.id === "one")).toEqual(pictures(first).find((element) => element.id === "one"))
    expect(stacked(second)).toEqual([])
  })

  it("arranges the pictures in a grid when there is no free room, and never lets them cover each other", () => {
    let current = setSlideImage(slide("agenda"), MINE, "bir.png", "one")!
    for (let index = 2; index <= 6; index += 1) {
      const before = pictures(current)
      current = setSlideImage(current, index % 2 ? MINE : OTHER, "foto.png", `p${index}`)!
      // Every earlier picture is still there with its file, crop and origin; only its place may differ.
      expect(pictures(current).slice(0, before.length).map(({ id, imageUrl, imageSource, crop }) => ({ id, imageUrl, imageSource, crop })))
        .toEqual(before.map(({ id, imageUrl, imageSource, crop }) => ({ id, imageUrl, imageSource, crop })))
      expect(stacked(current), `${index} pictures`).toEqual([])
      expect(covered(current), `${index} pictures`).toEqual([])
      expect(pictures(current).every((element) => inside(element) && !element.allowOverlap)).toBe(true)
    }
    expect(pictures(current)).toHaveLength(6)
  })

  it("has a free position only as something the person must agree to", () => {
    let full = slide("agenda")
    for (let index = 1; index <= 6; index += 1) full = setSlideImage(full, MINE, "foto.png", `p${index}`)!
    const result = addSlidePicture(full, OTHER, "yedi.png", "seventh")!
    expect(result.overlapping).toBe(true)
    expect(pictures(result.slide).find((element) => element.id === "seventh")!.allowOverlap).toBe(true)
    // The others are exactly as they were, and a caller that cannot ask adds nothing.
    expect(pictures(result.slide).slice(0, 6)).toEqual(pictures(full))
    expect(setSlideImage(full, OTHER, "yedi.png", "seventh")).toBeNull()
  })

  it("rotated pictures stay turned and apart in the grid", () => {
    const turned = rotatePicture(setSlideImage(slide("agenda"), MINE, "bir.png", "one")!, "one", 15)
    const both = setSlideImage(turned, OTHER, "iki.png", "two")!
    expect(pictures(both).find((element) => element.id === "one")!.rotation).toBe(15)
    expect(stacked(both)).toEqual([])
  })

  it("gives a slide too full for both a second slide instead of tiny text", () => {
    const long = Array.from({ length: 8 }, (_, index) => `Madde ${index + 1}: ${"işletim sistemi süreçlerin bellek kullanımını yönetir ve korur ".repeat(4)}`.trim())
    const crowded = slide("summary", { bullets: long })
    const result = addSlidePicture(crowded, MINE, "foto.png", "mine", undefined, "more")!
    expect(result.continuation).toMatchObject({ id: "more", title: "Bellek Yönetimi (devam)" })
    expect([...result.slide.bullets, ...result.continuation!.bullets]).toEqual(crowded.bullets)
    expect(covered(result.slide)).toEqual([])
    // Without a place for a second slide nothing is split and nothing is lost.
    expect(addSlidePicture(crowded, MINE, "foto.png", "mine")!.slide.bullets).toEqual(crowded.bullets)
  })

  it.each(Object.keys(ARRANGEMENTS) as Arrangement[])("can be placed as %s with the text clear of it", (arrangement) => {
    const added = setSlideImage(slide("text-image"), MINE, "foto.png", "mine")!
    const id = pictures(added).find((element) => element.imageUrl === MINE)!.id
    const result = arrangePicture(added, id, arrangement)
    expect(result.fits).toBe(true)
    expect(covered(result.slide)).toEqual([])
    expect(result.slide.elements!.find((element) => element.id === id)).toMatchObject(ARRANGEMENTS[arrangement].picture)
  })
})

describe("moving and resizing a picture", () => {
  const added = () => setSlideImage(slide("agenda"), MINE, "foto.png", "mine")!
  const moveTo = (value: Slide, box: Partial<PresentationElement>) => ({ ...value, elements: value.elements!.map((element) => element.id === "mine" ? { ...element, ...box } : element) })

  it("notices covered text and can move the text out of the way", () => {
    const dragged = moveTo(added(), { x: 0.07, y: 0.29, width: 0.36, height: 0.6 })
    expect(coveredText(dragged, "mine").map((element) => element.type)).toEqual(["list"])
    const settled = reflowAroundPicture(dragged, "mine")!
    expect(coveredText(settled, "mine")).toEqual([])
    expect(settled.elements!.find((element) => element.id === "mine")).toEqual(dragged.elements!.find((element) => element.id === "mine"))
  })

  it("reports no room when the picture takes the whole slide, and leaves chosen overlap alone", () => {
    const huge = moveTo(added(), { x: 0.02, y: 0.2, width: 0.96, height: 0.78 })
    expect(reflowAroundPicture(huge, "mine")).toBeNull()
    expect(coveredText(moveTo(huge, { allowOverlap: true }), "mine")).toEqual([])
  })

  it("keeps a usable size and stays on the slide, also when turned", () => {
    expect(keepInside({ x: 0.9, y: 0.95, width: 0.01, height: 0.02 })).toMatchObject({ ...PICTURE_MIN, x: 0.9, y: 0.9 })
    expect(keepInside({ x: 0.8, y: -0.2, width: 3, height: 0.5 })).toMatchObject({ x: 0, y: 0, width: 1 })
    let turned = added()
    for (let step = 0; step < 12; step += 1) {
      turned = rotatePicture(turned, "mine", 15)
      const picture = turned.elements!.find((element) => element.id === "mine")!
      expect(inside(picture)).toBe(true)
      expect(picture.x + picture.width).toBeLessThanOrEqual(1)
    }
    expect(rotatePicture(turned, "mine", 0).elements!.find((element) => element.id === "mine")!.rotation).toBe(0)
  })

  it("really turns the picture, a little smaller if it would reach the title or another picture", () => {
    for (const start of [added(), setSlideImage(added(), OTHER, "iki.png", "two")!]) {
      let current = start
      for (let step = 1; step <= 6; step += 1) {
        current = rotateClear(current, "mine", 15)!
        const picture = current.elements!.find((element) => element.id === "mine")!
        expect(picture.rotation).toBe(step * 15)
        expect(stacked(current)).toEqual([])
        expect(covered(current)).toEqual([])
      }
    }
  })

  it("snaps to the margins and to other elements", () => {
    expect(snapBox({ x: 0.075, y: 0.296, width: 0.3, height: 0.3 }, [], "move")).toMatchObject({ x: 0.07, y: 0.29 })
    expect(snapBox({ x: 0.2, y: 0.4, width: 0.365, height: 0.2 }, [{ x: 0.57, y: 0.5, width: 0.2, height: 0.2 }], "resize").width).toBeCloseTo(0.37)
  })

  it("steps through the layers it overlaps, and jumps to the front or the back", () => {
    // Layers matter where pictures overlap, which takes a free position.
    const both = setSlideImage(added(), OTHER, "iki.png", "two")!
    const two = { ...both, elements: both.elements!.map((element) => element.id === "two" ? { ...element, x: 0.6, y: 0.4, width: 0.3, height: 0.3, allowOverlap: true } : element) }
    const level = (value: Slide, id: string) => value.elements!.find((element) => element.id === id)!.zIndex
    const back = movePictureLayer(two, "two", "backward")
    expect(level(back, "two")).toBeLessThan(level(back, "mine"))
    const forward = movePictureLayer(back, "two", "forward")
    expect(level(forward, "two")).toBeGreaterThan(level(forward, "mine"))
    expect(level(movePictureLayer(two, "mine", "front"), "mine")).toBe(Math.max(...movePictureLayer(two, "mine", "front").elements!.map((element) => element.zIndex)))
    expect(level(movePictureLayer(two, "two", "back"), "two")).toBe(1)
  })

  it("duplicates without covering text or the original", () => {
    const copy = duplicatePicture(added(), "mine", "copy")!
    expect(pictures(copy).map((element) => element.imageUrl)).toEqual([MINE, MINE])
    expect(covered(copy)).toEqual([])
    expect(stacked(copy)).toEqual([])
  })

  it("duplicates into a full slide only with a free position that was agreed to", () => {
    let full = slide("agenda")
    for (let index = 1; index <= 6; index += 1) full = setSlideImage(full, MINE, "foto.png", `p${index}`)!
    expect(duplicatePicture(full, "p1", "copy")).toBeNull()
    expect(pictures(duplicatePicture(full, "p1", "copy", true)!).find((element) => element.id === "copy")!.allowOverlap).toBe(true)
  })

  it("notices a picture over another and can put them side by side", () => {
    const two = setSlideImage(added(), OTHER, "iki.png", "two")!
    const first = two.elements!.find((element) => element.id === "mine")!
    const onTop = { ...two, elements: two.elements!.map((element) => element.id === "two" ? { ...element, x: first.x, y: first.y } : element) }
    expect(coveredPictures(onTop, "two").map((element) => element.id)).toEqual(["mine"])
    expect(stacked(settlePicture(onTop, "two")!)).toEqual([])
  })

  it.each(Object.keys(ARRANGEMENTS) as Arrangement[])("keeps two pictures apart when one is placed as %s", (arrangement) => {
    const two = setSlideImage(added(), OTHER, "iki.png", "two")!
    const result = arrangePicture(two, "two", arrangement)
    expect(result.fits).toBe(true)
    expect(stacked(result.slide)).toEqual([])
    expect(covered(result.slide)).toEqual([])
  })

  it.each(["text-image", "image-text", "agenda", "summary", "comparison", "timeline", "process", "statistics", "cards-grid", "quote-fact", "title-cover", "full-image"] as SlideLayout[])("keeps two pictures apart after a change to the %s layout", (layout) => {
    const changed = changeSlideLayout(setSlideImage(added(), OTHER, "iki.png", "two")!, layout)
    expect(pictures(changed)).toHaveLength(2)
    expect(stacked(changed)).toEqual([])
  })

  it("does not bring a hidden picture back on top of another", () => {
    const two = setSlideImage(added(), OTHER, "iki.png", "two")!
    const shown = showSlidePicture(hideSlidePicture(two, "two")!, "two")!
    expect(stacked(shown)).toEqual([])
    expect(covered(shown)).toEqual([])
  })
})

describe("a slide whose picture is missing", () => {
  it("is a text slide, and text never widens into another picture", () => {
    const failed = slide("text-image", { imageUrl: AI })
    const primary = pictures(failed)[0].id
    const withMine = setSlideImage(failed, MINE, "foto.png", "mine")!
    const list = (value: Slide, unavailable: string[]) => resolveSlideVisuals(value, theme, { unavailableImages: new Set(unavailable) }).elements.find((element) => element.type === "list")!
    expect(list(failed, [primary]).width).toBeCloseTo(0.86)
    const mine = pictures(withMine).find((element) => element.imageUrl === MINE)!
    const widened = list(withMine, [primary])
    expect(widened.x + widened.width).toBeLessThanOrEqual(mine.x + 0.001)
    expect(list(removeSlideImage(failed)!, []).width).toBeCloseTo(0.86)
  })

  it("gives back the height of a picture that was below the text", () => {
    const added = setSlideImage(slide("agenda"), MINE, "foto.png", "mine")!
    const below = arrangePicture(added, "mine", "bottom").slide
    const height = (value: Slide) => value.elements!.find((element) => element.type === "list")!.height
    expect(height(removeSlideImage(below, "mine")!)).toBeGreaterThan(height(below) * 1.8)
  })
})

describe("replacing with an AI picture", () => {
  const own = () => setSlideImage(slide(), MINE, "foto.png", "mine")!

  it("asks before the person's own picture goes, and not for a generated one", () => {
    const ask = vi.fn(() => false)
    expect(mayReplacePicture(own(), ask)).toBe(false)
    expect(ask).toHaveBeenCalledWith(expect.stringContaining("sizin eklediğiniz dosya"))
    expect(mayReplacePicture(slide("text-image", { imageUrl: AI }), ask)).toBe(true)
    expect(ask).toHaveBeenCalledTimes(1)
    expect(mayReplacePicture(own(), () => true)).toBe(true)
  })

  it("swaps the picture in its place and leaves the others", () => {
    const two = setSlideImage(own(), OTHER, "iki.png", "two")!
    const swapped = putGeneratedPicture(two, AI, "memory chips", "new")!
    expect(pictures(swapped).map((element) => element.imageUrl)).toEqual([AI, OTHER])
    expect(pictures(swapped)[0]).toMatchObject({ imagePrompt: "memory chips", imageSource: { type: "generated" }, x: pictures(two)[0].x })
    expect(putGeneratedPicture(slide("agenda"), AI, "memory chips", "new")!.imageUrl).toBe(AI)
  })

  it("replaces the selected picture, not the first one, and drops the old file name", () => {
    const two = setSlideImage(own(), OTHER, "iki.png", "two")!
    const swapped = putGeneratedPicture(two, AI, "memory chips", "new", "two")!
    expect(pictures(swapped).map((element) => element.imageUrl)).toEqual([MINE, AI])
    expect(pictures(swapped)[1].altText).toBe(two.title)

    // Only the picture that is about to go decides whether to ask.
    const ask = vi.fn(() => false)
    const mixed = putGeneratedPicture(two, AI, "memory chips", "new", "two")!
    expect(mayReplacePicture(mixed, ask, "two")).toBe(true)
    expect(mayReplacePicture(mixed, ask, "mine")).toBe(false)
    expect(ask).toHaveBeenCalledTimes(1)
  })
})

describe("the toolbar", () => {
  const props = Object.fromEntries(["onAdd", "onDuplicate", "onDelete", "onMoveUp", "onMoveDown", "onSave", "onRegenerateText", "onRegenerateImage", "onExportPdf", "onExportPptx", "onUndo", "onRedo", "onRecheckPdf", "onToggleInspector", "onZoomChange", "onToggleGrid", "onToggleSnap"].map((name) => [name, () => {}]))
  const toolbar = (pictureSelected: boolean) => renderToStaticMarkup(createElement(SlideToolbar, {
    ...props, zoom: 1, showGrid: false, snapToGrid: true, pdfStatus: "ready", deckId: "d", isExportingPdf: false, isExportingPptx: false,
    canUndo: true, canRedo: false, isUndoing: false, isRedoing: false, isSaving: false, isDirty: false, inspectorOpen: true,
    pictureSelected, pictureToolsRef: () => {},
  } as never))

  it("swaps the general tools for the picture's while one is selected", () => {
    expect(toolbar(false)).toContain("Grid kapalı")
    expect(toolbar(true)).not.toContain("Grid kapalı")
    expect(toolbar(false)).toContain("AI görseliyle değiştir")
  })

  it("pins the deselect button beside the selection tools only", () => {
    const clear = () => {}
    const render = (extra: object) => renderToStaticMarkup(createElement(SlideToolbar, {
      ...props, zoom: 1, showGrid: false, snapToGrid: true, pdfStatus: "ready", deckId: "d", isExportingPdf: false, isExportingPptx: false,
      canUndo: true, canRedo: false, isUndoing: false, isRedoing: false, isSaving: false, isDirty: false, inspectorOpen: true,
      onClearSelection: clear, pictureToolsRef: clear, ...extra,
    } as never))
    expect(render({ pictureSelected: true })).toContain("Seçimi bırak")
    expect(render({ formatTools: createElement("span", null, "metin") })).toContain("Seçimi bırak")
    expect(render({})).not.toContain("Seçimi bırak")
  })

  it("offers every picture action", () => {
    const none = () => {}
    const html = renderToStaticMarkup(createElement(ImageTools, {
      box: { x: 0.57, y: 0.29, width: 0.36, height: 0.6, rotation: 15 }, picking: false, collides: true,
      onPickFocal: none, onCrop: none, onReplace: none, onHide: none, onLayer: none, onRemove: none,
      onRotate: none, onDuplicate: none, onArrange: none, onFree: none, onResolve: none, onClear: none,
    }))
    for (const label of ["Görsel yerleşimi", "Kırp: Doldur", "Yakınlaştır", "Uzaklaştır", "Odak noktası", "Görseli değiştir", "Bir öne", "Bir arkaya", "En öne", "En arkaya", "Sağa döndür", "Görseli çoğalt", "Görseli gizle", "Görseli kaldır", "Görsel metnin üstünde", "Metni kaydır"]) {
      expect(html).toContain(label)
    }
  })

  it("asks again soon for a PDF worker that is down", () => {
    expect(pdfPollInterval("unavailable")).toBeLessThan(pdfPollInterval("ready"))
    const badge = (status: "ready" | "unavailable") => renderToStaticMarkup(createElement(PdfWorkerBadge, { status, onRecheck() {} }))
    expect(badge("unavailable")).toContain("Tekrar kontrol et")
    expect(badge("ready")).toContain("PDF hazır")
    expect(badge("ready")).not.toContain("Tekrar kontrol et")
  })
})
