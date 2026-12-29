import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import ChatMessage from "../../components/chat/ChatMessage"
import KnowledgePanel from "../../components/chat/KnowledgePanel"
import { setSlideImage } from "../../lib/presentation/slideEdits"
import { buildDocumentUpdatePayload, canonicalizeSlide } from "../../lib/presentation/canonical"
import { slideDeckSchema, slideSchema } from "../../server/validation/schemas"
import type { KnowledgeFile } from "../../lib/knowledge/shared"

const URL = "/api/assets/123e4567-e89b-42d3-a456-426614174000"
const file = (patch: Partial<KnowledgeFile>): KnowledgeFile => ({
  id: "f1", kind: "document", fileName: "rapor.pdf", mimeType: "application/pdf", fileSize: 2048,
  status: "ready", createdAt: new Date(0).toISOString(), ...patch,
})
const panel = (props: Partial<Parameters<typeof KnowledgePanel>[0]>) => renderToStaticMarkup(createElement(KnowledgePanel, {
  files: [], uploads: [], mode: "sources", onModeChange() {}, onRemove() {}, onDismiss() {}, onBuildDeck() {}, ...props,
}))

describe("chat sources UI", () => {
  it("shows general mode until a document is uploaded, then source mode by default", () => {
    expect(panel({})).toContain("Genel bilgi modu")
    expect(panel({})).not.toContain("Yalnızca kaynaklardan cevapla")
    const loaded = panel({ files: [file({})] })
    expect(loaded).toContain("Kaynaklara dayalı mod")
    expect(loaded).toMatch(/type="checkbox" checked=""/)
    expect(loaded).toContain("Bu dokümana göre sunum oluştur")
    expect(panel({ files: [file({})], mode: "general" })).toContain("Genel bilgi modu")
  })

  it("shows upload progress and each processing state", () => {
    const html = panel({
      uploads: [{ key: "u", fileName: "büyük.pdf", progress: 40 }],
      files: [file({ status: "processing" }), file({ id: "f2", status: "failed", errorMessage: "Dosya işlenemedi." })],
    })
    for (const text of ["Yükleniyor %40", "İşleniyor", "Hata", "Dosya işlenemedi.", "dosyasını kaldır"]) expect(html).toContain(text)
    expect(html).not.toContain("Bu dokümana göre sunum oluştur")
  })

  it("renders citations of assistant messages as buttons only", () => {
    const content = "Cevap.\n\n[Kaynak: dosya.pdf, sayfa 4]"
    const assistant = renderToStaticMarkup(createElement(ChatMessage, { role: "assistant", content }))
    expect(assistant).toContain("<button")
    expect(assistant).toContain("[Kaynak: dosya.pdf, sayfa 4]")
    expect(renderToStaticMarkup(createElement(ChatMessage, { role: "user", content }))).not.toContain("<button")
    expect(renderToStaticMarkup(createElement(ChatMessage, { role: "assistant", content: "Kaynaksız." }))).not.toContain("<button")
  })
})

describe("uploaded pictures on slides", () => {
  it("fills the picture area of a layout that has one", () => {
    const slide = canonicalizeSlide({ id: "s", title: "T", bullets: ["a"], imagePrompt: "p", layout: "text-image" })
    const updated = setSlideImage(slide, URL, "foto.png", "new")!
    expect(updated.imageUrl).toBe(URL)
    expect(updated.elements!.filter((element) => element.type === "image")).toHaveLength(1)
    expect(updated.elements!.find((element) => element.type === "image")).toMatchObject({ imageUrl: URL, altText: "foto.png" })
    expect(slideSchema.safeParse(updated).success).toBe(true)
  })

  it("adds a picture box beside the text and keeps the other elements", () => {
    const slide = canonicalizeSlide({ id: "s", title: "T", bullets: ["a", "b"], imagePrompt: "", layout: "text-left" })
    const textOnly = { ...slide, elements: slide.elements!.filter((element) => element.type !== "image") }
    const updated = setSlideImage(textOnly, URL, "foto.png", "new")!
    expect(updated.elements).toHaveLength(textOnly.elements.length + 1)
    expect(slideSchema.safeParse(updated).success).toBe(true)
  })

  it("survives the autosave payload with its sources", () => {
    const sources = [{ sourceDocumentId: "f1", sourceFileName: "rapor.pdf", sourceSlide: 7 }]
    const deck = slideDeckSchema.parse({
      id: "123e4567-e89b-42d3-a456-426614174000", title: "T", themeName: "Modern", aspectRatio: "16:9",
      slides: [canonicalizeSlide({ id: "s", title: "T", bullets: [], imagePrompt: "", imageUrl: URL, sources })],
    })
    const payload = buildDocumentUpdatePayload(deck, 1)
    expect(payload.slides[0]).toMatchObject({ imageUrl: URL, sources })
  })

  it("accepts no other relative address", () => {
    for (const imageUrl of ["/etc/passwd", "/api/assets/../documents", "api/assets/x"]) {
      expect(slideSchema.shape.imageUrl.safeParse(imageUrl).success).toBe(false)
    }
  })
})
