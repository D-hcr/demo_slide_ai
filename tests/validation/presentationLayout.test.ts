import { describe, expect, it } from "vitest"
import { readFile } from "node:fs/promises"
import { canonicalizeDeck } from "../../lib/presentation/canonical"
import { elementsOverlap, estimateTextFontSize, inspectSlideLayout, normalizedBoxToPixels, scaledCanvasSize } from "../../lib/presentation/layout"
import { educationTheme, slideThemes } from "../../lib/slideThemes"

const deck = canonicalizeDeck({
  id: "123e4567-e89b-42d3-a456-426614174000",
  title: "Renderer",
  themeName: "Education",
  slides: [{
    id: "slide-1",
    title: "Çokuzunbirbaşlıkkelimeleriarasındaboşlukolmadandahiokunabilirkalmalı",
    bullets: ["Birinci açıklama", "İkinci açıklama"],
    imagePrompt: "Renderer verification image prompt",
    layout: "text-image",
  }],
})

describe("canonical renderer geometry", () => {
  it("maps normalized coordinates to a real 1280x720 canvas", () => {
    const element = deck.slides[0].elements![0]
    const box = normalizedBoxToPixels(element)
    expect(box.x).toBeCloseTo(89.6)
    expect(box.width).toBeCloseTo(1100.8)
    expect(scaledCanvasSize(640)).toEqual({ width: 640, height: 360, scale: 0.5 })
  })

  it("keeps canonical elements inside the canvas and exposes overlap checks", () => {
    const report = inspectSlideLayout(deck.slides[0], educationTheme)
    expect(report.outsideCanvas).toEqual([])
    expect(elementsOverlap(deck.slides[0].elements![0], deck.slides[0].elements![1])).toBe(false)
  })

  it("keeps long words intact and never fits text below the theme minimum", async () => {
    const title = deck.slides[0].elements![0]
    expect(estimateTextFontSize(title.text ?? "", title, educationTheme)).toBeGreaterThanOrEqual(18)
    const renderer = await readFile("components/slides/SlideCanvas.tsx", "utf8")
    expect(renderer).toContain('wordBreak: "normal"')
    expect(renderer).toContain('hyphens: "none"')
  })

  it("provides six distinct theme systems with readable minimum type", () => {
    expect(slideThemes.map((theme) => theme.name)).toEqual([
      "Modern", "Editorial", "Education", "Corporate", "Dark", "Minimal",
    ])
    expect(slideThemes.every((theme) => (theme.minimumFontSize ?? 0) >= 18)).toBe(true)
    expect(new Set(slideThemes.map((theme) => theme.palette.accent)).size).toBeGreaterThanOrEqual(5)
  })
})
