import { describe, expect, it } from "vitest"
import pptxgen from "pptxgenjs"
import { extractUnits } from "../../server/knowledge/extract"
import { chunkUnits, estimateTokens } from "../../server/knowledge/chunk"
import { normalizeFileName, validateUpload } from "../../server/knowledge/files"
import { formatCitation, parseCitations, uploadProblem } from "../../lib/knowledge/shared"
import { docx, pdf, png, pptx } from "./fixtures"

describe("text extraction", () => {
  it("reads PDF text and keeps page numbers", async () => {
    const units = await extractUnits("pdf", pdf(["Solar capacity doubled in 2024.", "Wind output fell slightly."]))
    expect(units.map((unit) => [unit.pageNumber, unit.text.trim()])).toEqual([
      [1, "Solar capacity doubled in 2024."],
      [2, "Wind output fell slightly."],
    ])
  })

  it("says that a PDF without text cannot be read", async () => {
    await expect(extractUnits("pdf", pdf([""]))).rejects.toThrow(/metin/i)
  })

  it("keeps PPTX slide numbers in presentation order with their titles", async () => {
    const units = await extractUnits("pptx", await pptx([
      { title: "Giriş", body: "Projenin amacı anlatılır." },
      { title: "Bütçe", body: "Toplam bütçe onaylandı." },
    ]))
    const budget = units.filter((unit) => unit.text.includes("Toplam bütçe"))
    expect(budget[0]).toMatchObject({ slideNumber: 2, heading: "Bütçe" })
    expect(units.find((unit) => unit.text.includes("Projenin"))).toMatchObject({ slideNumber: 1, heading: "Giriş" })
  })

  it("reads a PPTX written by a real generator", async () => {
    const deck = new pptxgen()
    deck.addSlide().addText("Birinci slaytın metni burada.", { x: 1, y: 1, w: 8, h: 1 })
    deck.addSlide().addText("İkinci slaytın metni burada.", { x: 1, y: 1, w: 8, h: 1 })
    const bytes = new Uint8Array(await deck.write({ outputType: "nodebuffer" }) as Buffer)
    const units = await extractUnits("pptx", bytes)
    expect(units.map((unit) => unit.slideNumber)).toEqual([1, 2])
  })

  it("keeps DOCX headings, including localised heading styles", async () => {
    const units = await extractUnits("docx", await docx([
      { text: "Yöntem", heading: true },
      { text: "Anket iki ay boyunca uygulandı." },
      { text: "Bulgular", heading: true },
      { text: "Katılım oranı yüksek çıktı." },
    ]))
    expect(units.find((unit) => unit.text.includes("Anket"))?.heading).toBe("Yöntem")
    expect(units.find((unit) => unit.text.includes("Katılım"))?.heading).toBe("Bulgular")
  })

  it("splits long text into bounded, overlapping chunks and drops noise", () => {
    const sentence = (index: number) => `Cümle ${index} enerji verimliliği hakkında ayrıntılı bir bilgi verir. `
    const text = Array.from({ length: 400 }, (_, index) => sentence(index)).join("")
    const chunks = chunkUnits([{ text, pageNumber: 3 }, { text: "--- 12 ---", pageNumber: 4 }])
    expect(chunks.length).toBeGreaterThan(3)
    expect(chunks.every((chunk) => chunk.pageNumber === 3)).toBe(true)
    expect(Math.max(...chunks.map((chunk) => chunk.tokenCount))).toBeLessThanOrEqual(800)
    expect(chunks.slice(0, -1).every((chunk) => chunk.tokenCount >= 500)).toBe(true)
    const tail = chunks[0].content.slice(-60)
    expect(chunks[1].content).toContain(tail.slice(tail.indexOf(" ") + 1).trim())
    expect(estimateTokens(chunks[0].content)).toBe(chunks[0].tokenCount)
  })
})

describe("upload validation", () => {
  it("rejects content that does not match the name or the declared type", async () => {
    await expect(validateUpload("rapor.pdf", "application/pdf", new TextEncoder().encode("<html>"))).rejects.toMatchObject({ status: 415 })
    await expect(validateUpload("resim.png", "image/png", pdf(["x"]))).rejects.toMatchObject({ status: 415 })
    await expect(validateUpload("not.txt", "text/html", new TextEncoder().encode("merhaba"))).rejects.toMatchObject({ status: 415 })
    await expect(validateUpload("virus.exe", "application/octet-stream", new Uint8Array([1]))).rejects.toMatchObject({ status: 415 })
    await expect(validateUpload("belge.docx", "", await pptx([{ title: "a", body: "b" }]))).rejects.toMatchObject({ status: 415 })
    await expect(validateUpload("resim.png", "image/png", png().slice(0, 40))).rejects.toMatchObject({ status: 415 })
  })

  it("accepts real files and enforces the size limit", async () => {
    await expect(validateUpload("resim.png", "image/png", png())).resolves.toMatchObject({ kind: "image" })
    await expect(validateUpload("rapor.pdf", "application/pdf", pdf(["x"]))).resolves.toMatchObject({ kind: "document" })
    await expect(validateUpload("büyük.txt", "text/plain", new Uint8Array(10 * 1024 * 1024 + 1).fill(97))).rejects.toMatchObject({ status: 413 })
    expect(uploadProblem({ name: "büyük.png", size: 9 * 1024 * 1024 })).toMatch(/en fazla 8 MB/)
  })

  it("removes paths and characters that could disguise a name", () => {
    expect(normalizeFileName("../../etc/pass[wd]\u202Efdp.pdf")).toBe("pass-wd-fdp.pdf")
    expect(normalizeFileName("C:\\x\\..\\")).toBe("dosya")
    expect(normalizeFileName(`${"a".repeat(300)}.docx`)).toHaveLength(120)
  })

  it("formats and parses citations", () => {
    const page = formatCitation({ fileName: "dosya.pdf", page: 4 })
    const slide = formatCitation({ fileName: "sunum.pptx", slide: 7 })
    expect(page).toBe("[Kaynak: dosya.pdf, sayfa 4]")
    expect(slide).toBe("[Kaynak: sunum.pptx, slayt 7]")
    expect(parseCitations(`Cevap.\n${page}\n${slide}`).filter((part) => part.type === "citation")).toEqual([
      { type: "citation", label: "Kaynak: dosya.pdf, sayfa 4", fileName: "dosya.pdf", location: "sayfa 4" },
      { type: "citation", label: "Kaynak: sunum.pptx, slayt 7", fileName: "sunum.pptx", location: "slayt 7" },
    ])
  })
})
