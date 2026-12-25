import { readFile } from "node:fs/promises"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import JSZip from "jszip"
import { describe, expect, it, vi } from "vitest"
import FormatToolbar from "../../components/slides/FormatToolbar"
import SlideCanvas from "../../components/slides/SlideCanvas"
import { extractSlidesStateFromDoc, buildSlidesArtifactEnvelope } from "../../lib/artifacts/slidesArtifact"
import { buildSlidesHtml } from "../../lib/export/pdfTemplate"
import { buildPptxBuffer } from "../../lib/export/pptxTemplate"
import { buildDocumentUpdatePayload, canonicalizeDeck, canonicalizeSlide } from "../../lib/presentation/canonical"
import { applyFormat, commonValue, fitBoxes, selectedTextElements, setFontSize } from "../../lib/presentation/formatting"
import { applyInlineText } from "../../lib/presentation/slideEdits"
import { resolveSlideVisuals } from "../../lib/presentation/theming"
import { getThemeByName } from "../../lib/slideThemes"
import { buildSlideTheme, completeThemeInput, DEFAULT_CUSTOM_THEME, PALETTE_FIELDS, themeInputFrom } from "../../lib/theme/customTheme"
import { parseColor, rgbText } from "../../lib/ui/color"
import { readInspectorChoice } from "../../lib/ui/preferences"
import type { CustomTheme, PresentationElement, Slide } from "../../types/slide"

vi.mock("next/link", () => ({ default: (props: Record<string, unknown>) => createElement("a", props) }))

const theme = getThemeByName("Modern")
let next = 0
const slide: Slide = canonicalizeSlide({
  id: "s1",
  type: "content",
  layout: "text-image",
  title: "Başlık metni",
  bullets: ["Birinci", "İkinci"],
  imagePrompt: "görsel",
  imageUrl: "https://image.pollinations.ai/prompt/test",
}, () => `el-${next++}`)

const title = slide.elements!.find((element) => element.type === "text" && element.text === slide.title)!
const list = slide.elements!.find((element) => element.type === "list")!
const image = slide.elements!.find((element) => element.type === "image")!
const byId = (value: Slide, id: string) => value.elements!.find((element) => element.id === id)!

const formatted: Slide = applyFormat(slide, [title.id, list.id], {
  color: "#aa0033",
  italic: true,
  underline: true,
  highlightColor: "#ffee00",
  letterSpacing: 0.05,
})
const numbered = applyFormat(formatted, [list.id], { listStyle: "number" })

describe("editor columns", () => {
  it("puts the inspector between the chat and the thumbnails, with the canvas last", async () => {
    const source = await readFile("components/slides/SlideWorkspace.tsx", "utf8")
    const inspector = source.indexOf('<aside aria-label="Inspector"')
    const rail = source.indexOf("<SlideList")
    const stage = source.indexOf("ref={stageRef}")
    expect(inspector).toBeGreaterThan(0)
    expect(rail).toBeGreaterThan(inspector)
    expect(stage).toBeGreaterThan(rail)
    // A real column that takes its width away only while it is open, never a layer over the canvas.
    expect(source).toContain("{inspectorOpen ? <aside")
    expect(source).toContain("w-[300px] shrink-0 flex-col overflow-y-auto border-r")
    expect(source).not.toMatch(/absolute inset-y-0 right-0/)
    // The canvas takes what is left and may shrink, so the page never scrolls sideways.
    expect(source).toContain("min-h-0 min-w-0 flex-1 overflow-auto")
  })

  it("keeps the chosen widths for the other columns, each scrolling on its own", async () => {
    const chat = await readFile("components/chat/ChatWorkspace.tsx", "utf8")
    const rail = await readFile("components/slides/SlideList.tsx", "utf8")
    expect(chat).toContain("w-80 shrink-0")
    expect(rail).toContain("min-h-0 w-[190px] shrink-0 overflow-y-auto")
  })

  it("tells a stored inspector choice apart from none", () => {
    expect(readInspectorChoice({ getItem: () => "true" })).toBe(true)
    expect(readInspectorChoice({ getItem: () => "false" })).toBe(false)
    expect(readInspectorChoice({ getItem: () => null })).toBeNull()
  })
})

describe("text formatting", () => {
  it("changes only the selected text elements", () => {
    const changed = applyFormat(slide, [title.id, image.id], { color: "#aa0033", italic: true })
    expect(byId(changed, title.id)).toMatchObject({ color: "#aa0033", italic: true })
    expect(byId(changed, list.id)).toEqual(list)
    expect(byId(changed, image.id)).toEqual(image)
    expect(selectedTextElements(slide.elements!, [title.id, image.id]).map((element) => element.id)).toEqual([title.id])
  })

  it("reports a value only when the whole selection shares it", () => {
    const selected = selectedTextElements(formatted.elements!, [title.id, list.id])
    expect(commonValue(selected, (element) => element.italic)).toBe(true)
    expect(commonValue(selected, (element) => element.type)).toBeUndefined()
  })

  it("uses a chosen font size as it is and makes the box tall enough", () => {
    const resolved = resolveSlideVisuals(slide, theme).elements
    const larger = setFontSize(slide, [title.id], resolved, 80)
    expect(byId(larger, title.id)).toMatchObject({ fontSize: 80, sizeLocked: true })
    expect(byId(larger, title.id).height).toBeGreaterThanOrEqual(title.height)
    expect(byId(larger, list.id)).toEqual(list)
    expect(resolveSlideVisuals(larger, theme).elements.find((element) => element.id === title.id)!.fontSize).toBe(80)
    expect(byId(setFontSize(slide, [title.id], resolved, 500), title.id).fontSize).toBe(96)
  })

  it("keeps new lines and grows the box instead of shrinking without limit", () => {
    const long = Array.from({ length: 8 }, (_, index) => `${index + 1}. uzun başlık satırı`).join("\n")
    const typed = applyInlineText(slide, title.id, long)
    expect(byId(typed, title.id).text!.split("\n")).toHaveLength(8)
    const fitted = fitBoxes(typed, [title.id], resolveSlideVisuals(typed, theme).elements)
    const box = byId(fitted, title.id)
    expect(box.height).toBeGreaterThan(title.height)
    expect(box.y + box.height).toBeLessThanOrEqual(1.0001)
  })

  it("saves and reads back every style", () => {
    const deck = canonicalizeDeck({ id: "123e4567-e89b-42d3-a456-426614174000", title: "Sunum", themeName: "Modern", slides: [numbered] })
    const payload = buildDocumentUpdatePayload(deck, 1)
    const stored = extractSlidesStateFromDoc({ id: deck.id, title: deck.title, themeName: deck.themeName!, content: buildSlidesArtifactEnvelope({ docId: deck.id, title: deck.title, themeName: deck.themeName, state: { deck: { ...deck, slides: payload.slides }, past: [], future: [] } }) })
    const element = stored.state.deck.slides[0].elements!.find((item) => item.type === "list")!
    expect(element).toMatchObject({ color: "#aa0033", italic: true, underline: true, highlightColor: "#ffee00", letterSpacing: 0.05, listStyle: "number" })
  })

  it("draws the styles on the canvas", () => {
    const html = renderToStaticMarkup(createElement(SlideCanvas, { slide: numbered, theme }))
    for (const style of ["color:#aa0033", "font-style:italic", "text-decoration:underline", "background-color:#ffee00", "letter-spacing:0.05em", "list-style:decimal"]) {
      expect(html).toContain(style)
    }
  })

  it("draws the styles in the PDF", () => {
    const html = buildSlidesHtml([numbered], theme)
    for (const style of ["#aa0033", "italic", "underline", "#ffee00", "0.05em", "<ol"]) expect(html).toContain(style)
  })

  it("draws the styles and the picture crop in the PPTX", async () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    const cropped = applyFormat(numbered, [], {})
    const withImage: Slide = {
      ...cropped,
      imageUrl: png,
      elements: cropped.elements!.map((element): PresentationElement => element.type === "image"
        ? { ...element, imageUrl: png, crop: { objectFit: "cover", zoom: 2, focalX: 0.5, focalY: 0.5 } }
        : element),
    }
    const buffer = await buildPptxBuffer({ deckTitle: "Sunum", slides: [withImage], theme })
    const zip = await JSZip.loadAsync(buffer)
    const xml = await zip.file("ppt/slides/slide1.xml")!.async("string")
    expect(xml).toContain('i="1"')
    expect(xml).toContain('u="sng"')
    expect(xml).toContain("AA0033")
    expect(xml).toContain("FFEE00")
    expect(xml).toContain("buAutoNum")
    const crop = xml.match(/<a:srcRect l="(-?\d+)" r="(-?\d+)" t="(-?\d+)" b="(-?\d+)"\/>/)
    expect(crop).not.toBeNull()
    // Twice the zoom about the centre hides at least a quarter of the picture on every side.
    for (const value of crop!.slice(1)) expect(Number(value)).toBeGreaterThanOrEqual(24_900)
  })
})

describe("canvas tools", () => {
  const canvas = (selectedIds: string[]) => renderToStaticMarkup(createElement(SlideCanvas, {
    slide,
    theme,
    interactive: true,
    enableImageGeneration: true,
    selectedIds,
    onImageCrop: () => {},
    onImageRemoved: () => {},
    onImageFallback: () => {},
    onImageGenerated: () => {},
  }))

  it("offers the picture actions on the selected picture only", () => {
    const html = canvas([image.id])
    for (const label of ["Görseli yenile", "Görseli kaldır", "Kırp: Doldur", "Yakınlaştır", "Odak noktası", "Placeholder kullan"]) {
      expect(html).toContain(label)
    }
    expect(canvas([title.id])).not.toContain("Görsel araçları")
  })

  it("saves only on blur or Ctrl+Enter, so Enter makes a new line", async () => {
    const source = await readFile("components/slides/SlideCanvas.tsx", "utf8")
    expect(source).toContain('event.key === "Enter" && !event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey)')
    expect(source).toContain('event.key === "Escape"')
    expect(source).toContain("onBlur")
  })

  it("shows the text tools for a text selection and none otherwise", () => {
    const render = (selectedIds: string[]) => renderToStaticMarkup(createElement(FormatToolbar, { slide: numbered, theme, selectedIds, onChange: () => {}, onClear: () => {} }))
    const html = render([title.id, list.id])
    for (const label of ["Yazı tipi", "Yazı boyutu", "Yazıyı büyüt", "Yazıyı küçült", "Kalın", "İtalik", "Altı çizili", "Yazı rengi", "Vurgulama rengi", "Sola hizala", "Ortala", "Sağa hizala", "Satır aralığı", "Harf aralığı", "Madde stili", "Kutu arka planı", "Kenarlık", "Opaklık", "2 metin seçili"]) {
      expect(html).toContain(label)
    }
    expect(render([image.id])).toBe("")
  })
})

describe("theme palette", () => {
  const custom: CustomTheme = {
    ...DEFAULT_CUSTOM_THEME,
    id: "123e4567-e89b-42d3-a456-426614174001",
    colors: { ...DEFAULT_CUSTOM_THEME.colors, accent: "#111111", accent2: "#222222", accent3: "#333333" },
  }

  it("lists every colour the palette has, with three accents", () => {
    const keys = PALETTE_FIELDS.map(([key]) => key)
    for (const key of ["canvas", "surface", "card", "primaryText", "secondaryText", "accent", "accent2", "accent3", "border", "shadow", "highlight", "danger", "success"]) {
      expect(keys).toContain(key)
    }
    const tokens = buildSlideTheme(custom).tokens
    expect([tokens.accent, tokens.accentSecondary, tokens.accentTertiary]).toEqual(["#111111", "#222222", "#333333"])
  })

  it("starts a palette from a built-in theme and completes an older saved one", () => {
    const started = themeInputFrom(getThemeByName("Modern"), "Kopya")
    expect(Object.values(started.colors).every((color) => /^#[0-9a-fA-F]{6}$/.test(color!))).toBe(true)
    const { accent2, accent3, shadow, highlight, ...older } = custom.colors
    void accent2; void accent3; void shadow; void highlight
    const completed = completeThemeInput({ ...custom, colors: older })
    expect(completed.colors.accent).toBe("#111111")
    for (const key of ["accent2", "accent3", "shadow", "highlight"] as const) expect(completed.colors[key]).toMatch(/^#/)
  })

  it("accepts typed HEX and RGB values", () => {
    expect(parseColor("#ABC")).toBe("#aabbcc")
    expect(parseColor("rgb(255, 0, 16)")).toBe("#ff0010")
    expect(parseColor("255,0,16")).toBe("#ff0010")
    expect(parseColor("kırmızı")).toBeNull()
    expect(rgbText("#ff0010")).toContain("255")
  })
})
