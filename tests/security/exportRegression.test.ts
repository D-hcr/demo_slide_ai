import { describe, expect, it } from "vitest"
import { buildSlidesHtml } from "../../lib/export/pdfTemplate"
import { buildPptxBuffer } from "../../lib/export/pptxTemplate"
import { defaultTheme } from "../../lib/slideThemes"

const slides = [
  {
    id: "slide-1",
    title: "Security <Review>",
    bullets: ["First & second", "No regression"],
    imagePrompt: "",
    layout: "text-left" as const,
  },
]

const canonicalSlides = [{
  id: "canonical-1",
  title: "Canonical title",
  bullets: ["Editable point"],
  imagePrompt: "",
  layout: "text-image",
  background: { color: "#fff7ed" },
  elements: [
    { id: "text-1", type: "text" as const, x: 0.1, y: 0.1, width: 0.8, height: 0.2, rotation: 0, zIndex: 2, opacity: 1, hidden: false, text: "Editable canonical text", fontSize: 42 },
    { id: "hidden-1", type: "text" as const, x: 0.1, y: 0.4, width: 0.8, height: 0.1, rotation: 0, zIndex: 2, opacity: 1, hidden: true, text: "Must not export" },
  ],
}]

describe("export regressions", () => {
  it("keeps PDF output at 16:9 and escapes presentation content", () => {
    const html = buildSlidesHtml(slides, defaultTheme)
    expect(html).toContain("@page { size: 1280px 720px")
    expect(html).toContain("Security &lt;Review&gt;")
    expect(html).toContain("First &amp; second")
    expect(html).not.toContain("- height:")
    expect(html).not.toContain("+ height:")
  })

  it("produces a valid PPTX zip container", async () => {
    const output = await buildPptxBuffer({ slides, theme: defaultTheme, deckTitle: "Security" })
    expect(output.subarray(0, 2).toString("ascii")).toBe("PK")
  })

  it("exports canonical editable text, backgrounds, and excludes hidden elements", async () => {
    const html = buildSlidesHtml(canonicalSlides, defaultTheme)
    expect(html).toContain("Editable canonical text")
    expect(html).toContain("background:#fff7ed")
    expect(html).not.toContain("Must not export")

    const output = await buildPptxBuffer({ slides: canonicalSlides, theme: defaultTheme, deckTitle: "Canonical" })
    const archiveDirectory = output.toString("latin1")
    expect(archiveDirectory.match(/ppt\/slides\/slide1\.xml/g)?.length).toBeGreaterThanOrEqual(1)
    expect(output.subarray(0, 2).toString("ascii")).toBe("PK")
  })
})
