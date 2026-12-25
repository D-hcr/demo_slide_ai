import { describe, expect, it } from "vitest"
import { isImageHydrationOnly } from "../../lib/artifacts/slidesArtifact"
import { canonicalizeSlide, synchronizeSlideElements } from "../../lib/presentation/canonical"
import { resolveSlideVisuals } from "../../lib/presentation/theming"
import { slideThemes, getThemeByName } from "../../lib/slideThemes"
import { isGenericFiller, removeGenericFiller } from "../../server/ai/presentationQuality"
import type { SlideDeck } from "../../server/validation/schemas"

const slide = canonicalizeSlide({
  id: "slide-1",
  title: "Bulut bilişim nedir?",
  bullets: ["Kaynaklar internetten kiralanır", "Kullandığın kadar ödersin", "Kapasite hızla artırılır"],
  imagePrompt: "Cloud datacenter illustration",
  layout: "cards-grid",
})

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (left: string, right: string) => {
  const [high, low] = [luminance(left), luminance(right)].sort((a, b) => b - a)
  return (high + 0.05) / (low + 0.05)
}

describe("theme system", () => {
  it.each(slideThemes.map((theme) => [theme.name, theme] as const))("%s keeps text readable", (_name, theme) => {
    const { tokens } = theme
    for (const background of [tokens.canvasBackground, tokens.surface]) {
      expect(contrast(tokens.primaryText, background)).toBeGreaterThanOrEqual(7)
      expect(contrast(tokens.secondaryText, background)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(tokens.mutedText, background)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it("changes fonts, cards, decoration and text color, not only the background", () => {
    const signatures = slideThemes.map((theme) => {
      const visuals = resolveSlideVisuals(slide, theme)
      const card = visuals.elements.find((element) => element.role === "card")!
      const title = visuals.elements.find((element) => element.role === "title")!
      return JSON.stringify([title.fontFamily, title.color, card.backgroundColor, card.radius, card.border, card.shadow, visuals.decorations])
    })
    expect(new Set(signatures).size).toBe(6)
  })

  it("restyles elements stored with the old hardcoded defaults but respects user choices", () => {
    const legacy = {
      ...slide,
      elements: slide.elements!.map((element) => element.text === slide.title
        ? { ...element, fontFamily: "Inter", color: "#111827" }
        : element),
    }
    const dark = getThemeByName("Dark")
    expect(resolveSlideVisuals(legacy, dark).elements.find((element) => element.role === "title"))
      .toMatchObject({ color: dark.tokens.primaryText, fontFamily: dark.tokens.headingFont })
    const custom = { ...legacy, elements: legacy.elements.map((element) => ({ ...element, color: "#ff0000" })) }
    expect(resolveSlideVisuals(custom, dark).elements.find((element) => element.role === "title")?.color).toBe("#ff0000")
  })

  it("keeps themed type inside the readable ranges", () => {
    for (const theme of slideThemes) {
      for (const element of resolveSlideVisuals(slide, theme).elements) {
        if (element.role === "title") {
          expect(element.fontSize).toBeGreaterThanOrEqual(32)
          expect(element.fontSize).toBeLessThanOrEqual(56)
        }
        if (element.role === "cardText") expect(element.fontSize).toBeGreaterThanOrEqual(20)
      }
    }
  })

  it("keeps every card element aligned with its bullet after a rewrite", () => {
    const updated = synchronizeSlideElements(slide, { ...slide, bullets: ["Bir", "İki", "Üç", "Dört"] })
    expect(updated.elements!.filter((element) => element.type === "text" && element.text !== updated.title)
      .map((element) => element.text)).toEqual(["Bir", "İki", "Üç", "Dört"])
  })
})

describe("image saves and filler", () => {
  const deck: SlideDeck = { id: "123e4567-e89b-42d3-a456-426614174000", title: "D", themeName: "Modern", slides: [
    canonicalizeSlide({ id: "slide-1", title: "A", bullets: ["b"], imagePrompt: "prompt", layout: "text-image" }),
  ] }
  const withImage: SlideDeck = {
    ...deck,
    slides: deck.slides.map((item) => ({
      ...item,
      imageUrl: "https://image.pollinations.ai/prompt/a",
      elements: item.elements!.map((element) => element.type === "image"
        ? { ...element, imageUrl: "https://image.pollinations.ai/prompt/a", imageFallback: false }
        : element),
    })),
  }

  it("does not count a freshly generated image as an undo step", () => {
    const hydrated = { ...withImage, slides: withImage.slides.map((item) => ({
      ...item, elements: item.elements!.map((element) => element.type === "image" ? { ...element, imageFallback: undefined } : element),
    })) }
    expect(isImageHydrationOnly(deck, hydrated)).toBe(true)
    expect(isImageHydrationOnly(withImage, deck)).toBe(false)
    expect(isImageHydrationOnly(deck, { ...withImage, themeName: "Dark" })).toBe(false)
    expect(isImageHydrationOnly(deck, { ...withImage, slides: [] })).toBe(false)
  })

  it("strips placeholder sentences only when real bullets remain", () => {
    expect(isGenericFiller("Bulut için temel mesajı netleştiren kısa açıklama")).toBe(true)
    expect(removeGenericFiller({ bullets: ["Öne çıkan bilgi", "Sunucu kiralanır", "Ödeme kullanım kadar"] }).bullets)
      .toEqual(["Sunucu kiralanır", "Ödeme kullanım kadar"])
    expect(removeGenericFiller({ bullets: ["Öne çıkan bilgi", "Sunucu kiralanır"] }).bullets).toHaveLength(2)
  })
})

describe("a side picture that is not available", () => {
  const slide = canonicalizeSlide({
    id: "s1", title: "Bulutun tanımı", bullets: ["Bir", "İki", "Üç"], imagePrompt: "cloud", layout: "text-image",
  })
  const image = slide.elements!.find((element) => element.type === "image")!

  it("takes no area and gives its width to the text", () => {
    const theme = getThemeByName("Modern")
    const before = resolveSlideVisuals(slide, theme).elements.find((element) => element.role === "list")!
    const after = resolveSlideVisuals(slide, theme, { unavailableImages: new Set([image.id]) })
    const list = after.elements.find((element) => element.role === "list")!
    expect(list.x).toBeCloseTo(before.x)
    expect(list.x + list.width).toBeCloseTo(image.x + image.width)
    const strip = after.elements.find((element) => element.id === image.id)!
    expect(strip.collapsed).toBe(true)
    expect(strip.height).toBeLessThan(0.1)
    expect(strip.y).toBeGreaterThanOrEqual(list.y + list.height)
  })

  it("leaves the stored slide untouched", () => {
    const copy = structuredClone(slide)
    resolveSlideVisuals(slide, getThemeByName("Dark"), { unavailableImages: new Set([image.id]) })
    expect(slide).toEqual(copy)
  })
})
