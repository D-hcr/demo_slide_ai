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
})
