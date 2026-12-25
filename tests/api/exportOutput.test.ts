import { afterEach, describe, expect, it, vi } from "vitest"
import { buildPptxBuffer } from "../../lib/export/pptxTemplate"
import { renderPdfViaWorker } from "../../lib/export/pdfClient"
import { canonicalizeSlide } from "../../lib/presentation/canonical"
import { modernTheme } from "../../lib/slideThemes"

describe("export output contracts", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("builds a PPTX ZIP when canonical elements are present", async () => {
    const slide = canonicalizeSlide({
      id: "slide-1",
      title: "Export test",
      bullets: ["One", "Two"],
      imagePrompt: "A clean export illustration",
      layout: "text-image",
    })
    const buffer = await buildPptxBuffer({ slides: [slide], theme: modernTheme, deckTitle: "Export test" })
    expect(buffer[0]).toBe(0x50)
    expect(buffer[1]).toBe(0x4b)
  })

  it("accepts only a real PDF worker response", async () => {
    const target = {
      kind: "local" as const,
      url: "http://localhost:8787/render",
      token: "test-token",
    }
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])
    vi.stubGlobal("fetch", vi.fn(async () => new Response(pdf, {
      headers: { "content-type": "application/pdf" },
    })))
    const result = await renderPdfViaWorker({
      target,
      html: "<html></html>",
      timeoutMs: 100,
    })
    expect(result.slice(0, 5).toString("ascii")).toBe("%PDF-")
  })
})
