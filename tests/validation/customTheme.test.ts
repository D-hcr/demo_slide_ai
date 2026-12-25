import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import JSZip from "jszip"
import SlideCanvas from "../../components/slides/SlideCanvas"
import { buildSlidesArtifactEnvelope, extractSlidesStateFromDoc } from "../../lib/artifacts/slidesArtifact"
import { buildSlidesHtml } from "../../lib/export/pdfTemplate"
import { buildPptxBuffer } from "../../lib/export/pptxTemplate"
import { buildDocumentUpdatePayload, canonicalizeDeck } from "../../lib/presentation/canonical"
import { resolveSlideVisuals } from "../../lib/presentation/theming"
import { buildSlideTheme, DEFAULT_CUSTOM_THEME, resolveDeckTheme, themeContrast } from "../../lib/theme/customTheme"
import { applyThemeChoice, deckThemeChoice, themeChoices } from "../../lib/theme/themeChoices"
import { customThemeSchema, slideThemeSchema } from "../../server/validation/schemas"
import type { CustomTheme } from "../../types/slide"

const custom: CustomTheme = {
  ...DEFAULT_CUSTOM_THEME,
  id: "123e4567-e89b-42d3-a456-426614174001",
  name: "Deniz",
  colors: { ...DEFAULT_CUSTOM_THEME.colors, canvas: "#001122", primaryText: "#fefefe", accent: "#ff8800" },
  typography: { ...DEFAULT_CUSTOM_THEME.typography, headingFont: "serif", titleSize: 40, bodySize: 18, letterSpacing: 0.02 },
  style: { ...DEFAULT_CUSTOM_THEME.style, accentBar: "none", divider: "accent", cardRadius: 7 },
}

const deck = canonicalizeDeck({
  id: "123e4567-e89b-42d3-a456-426614174000",
  title: "Tema testi",
  themeName: "Modern",
  customTheme: custom,
  slides: [{
    id: "slide-1",
    title: "Başlık",
    bullets: ["Birinci", "İkinci"],
    imagePrompt: "plain illustration, no text",
    layout: "text-image",
  }],
})

describe("user slide themes", () => {
  it("accepts only hex colours, listed fonts and bounded numbers", () => {
    expect(customThemeSchema.safeParse(custom).success).toBe(true)
    for (const invalid of [
      { ...custom, colors: { ...custom.colors, canvas: "red;} body{display:none" } },
      { ...custom, typography: { ...custom.typography, headingFont: "Comic" } },
      { ...custom, typography: { ...custom.typography, titleSize: 400 } },
      { ...custom, name: "" },
      { ...custom, extra: true },
    ]) expect(customThemeSchema.safeParse(invalid).success).toBe(false)
  })

  it("builds the same theme shape as the built-in themes and applies every choice", () => {
    const theme = buildSlideTheme(custom)
    expect(slideThemeSchema.safeParse(theme).success).toBe(true)
    const visuals = resolveSlideVisuals(deck.slides[0], theme)
    expect(visuals.background).toBe("#001122")
    const title = visuals.elements.find((element) => element.role === "title")!
    expect(title).toMatchObject({ color: "#fefefe", fontSize: 40, letterSpacing: 0.02 })
    expect(title.fontFamily).toContain("Georgia")
    expect(visuals.elements.find((element) => element.role === "list")).toMatchObject({ fontSize: 18, bulletColor: "#ff8800" })
    expect(visuals.decorations.map((item) => item.key)).toEqual(["divider", "divider-accent"])
  })

  it("flags unreadable colour pairs", () => {
    expect(themeContrast(DEFAULT_CUSTOM_THEME.colors).every((item) => item.ok)).toBe(true)
    const pale = themeContrast({ ...DEFAULT_CUSTOM_THEME.colors, primaryText: "#eeeeee" })
    expect(pale.filter((item) => !item.ok).map((item) => item.label)).toContain("Ana metin / tuval")
  })

  it("is picked and dropped through the theme chooser", () => {
    expect(themeChoices([custom]).at(-1)).toMatchObject({ key: `custom:${custom.id}`, label: "Deniz" })
    expect(deckThemeChoice(deck)).toMatchObject({ label: "Deniz" })
    const builtIn = applyThemeChoice(deck, "Dark", [custom])
    expect(builtIn).toMatchObject({ themeName: "Dark", customTheme: undefined })
    expect(applyThemeChoice(builtIn, `custom:${custom.id}`, [custom]).customTheme).toEqual(custom)
    expect(applyThemeChoice(deck, "custom:gone", [])).toBe(deck)
  })

  it("travels with the deck through saving, reloading and undo history", () => {
    expect(buildDocumentUpdatePayload(deck, 1).customTheme).toEqual(custom)
    expect(buildDocumentUpdatePayload({ ...deck, customTheme: undefined }, 1).customTheme).toBeNull()
    const content = buildSlidesArtifactEnvelope({
      docId: deck.id, title: deck.title, themeName: deck.themeName,
      state: { deck, past: [deck], future: [] },
    })
    const stored = { id: deck.id, title: deck.title, themeName: "Modern", content: JSON.parse(JSON.stringify(content)) }
    const { state } = extractSlidesStateFromDoc(stored)
    expect(state.deck.customTheme).toEqual(custom)
    expect(state.past[0].customTheme).toEqual(custom)
    stored.content.artifact.state.deck.customTheme.colors.canvas = "url(x)"
    expect(extractSlidesStateFromDoc(stored).state.deck.customTheme).toBeUndefined()
  })

  it("looks the same on the canvas, in the PDF and in the PPTX", async () => {
    const theme = resolveDeckTheme(deck)
    const canvas = renderToStaticMarkup(createElement(SlideCanvas, { slide: deck.slides[0], theme }))
    const html = buildSlidesHtml(deck.slides as never, theme)
    for (const value of ["#001122", "#fefefe", "letter-spacing:0.02em"]) {
      expect(canvas).toContain(value)
      expect(html).toContain(value)
    }
    const zip = await JSZip.loadAsync(await buildPptxBuffer({ slides: [deck.slides[0]], theme, deckTitle: "Tema testi" }))
    const xml = await zip.file("ppt/slides/slide1.xml")!.async("string")
    expect(xml).toContain("001122")
    expect(xml).toContain("FEFEFE")
    expect(xml).toContain('typeface="Georgia"')
    expect(xml).toMatch(/spc="\d+"/)
  })
})
