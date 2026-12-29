/** Turns an uploaded file into text units that remember where they came from. */
import { extractText, getDocumentProxy } from "unpdf"
import { KNOWLEDGE_LIMITS } from "./limits"
import { IngestError } from "./errors"
import { createZipReader, openZip } from "./zip"
import { xmlTokens } from "./xml"

export type DocumentFormat = "pdf" | "docx" | "pptx" | "txt" | "md"

export type TextUnit = {
  text: string
  pageNumber?: number
  slideNumber?: number
  heading?: string
}

async function pdfUnits(bytes: Uint8Array): Promise<TextUnit[]> {
  let pages: string[]
  // PDF.js takes ownership of the buffer it is given.
  const data = new Uint8Array(bytes)
  try {
    const pdf = await getDocumentProxy(data, { verbosity: 0 })
    try {
      if (pdf.numPages > KNOWLEDGE_LIMITS.pdfPages) {
        throw new IngestError(`PDF en fazla ${KNOWLEDGE_LIMITS.pdfPages} sayfa olabilir.`)
      }
      pages = (await extractText(pdf, { mergePages: false })).text
    } finally {
      await pdf.loadingTask.destroy()
    }
  } catch (error) {
    if (error instanceof IngestError) throw error
    if (error instanceof Error && error.name === "PasswordException") throw new IngestError("Parola korumalı PDF okunamıyor.")
    throw new IngestError("PDF okunamadı; dosya bozuk olabilir.")
  }
  const units = pages.map((text, index) => ({ text: text.trim(), pageNumber: index + 1 })).filter((unit) => unit.text)
  if (!units.length) {
    throw new IngestError("PDF’te seçilebilir metin bulunamadı. Taranmış (görüntü) sayfalar için OCR henüz desteklenmiyor.")
  }
  return units
}

/** Style IDs that are headings, found by name so localised Word versions work too. */
function headingStyles(stylesXml: string | null) {
  const headings = new Set<string>()
  let current = ""
  for (const token of xmlTokens(stylesXml ?? "")) {
    if (token.type !== "open") continue
    if (token.name === "w:style") current = token.attributes["w:styleId"] ?? ""
    else if (token.name === "w:name" && /^(heading \d|title)$/i.test(token.attributes["w:val"] ?? "")) headings.add(current)
    else if (token.name === "w:outlineLvl" && Number(token.attributes["w:val"]) < 9) headings.add(current)
  }
  return headings
}

async function docxUnits(bytes: Uint8Array): Promise<TextUnit[]> {
  const read = createZipReader(await openZip(bytes))
  const document = await read("word/document.xml")
  if (document === null) throw new IngestError("Geçerli bir DOCX dosyası değil.")
  const headings = headingStyles(await read("word/styles.xml"))

  const units: TextUnit[] = []
  let heading: string | undefined
  let text = ""
  let style = ""
  let inText = false
  for (const token of xmlTokens(document)) {
    if (token.type === "text") {
      if (inText) text += token.text
    } else if (token.type === "open") {
      if (token.name === "w:t") inText = !token.selfClosing
      else if (token.name === "w:tab") text += " "
      else if (token.name === "w:br") text += "\n"
      else if (token.name === "w:pStyle") style = token.attributes["w:val"] ?? ""
    } else if (token.name === "w:t") {
      inText = false
    } else if (token.name === "w:p") {
      const value = text.trim()
      if (value) {
        if (headings.has(style) || /^(heading|balk|title)\d*$/i.test(style)) heading = value.slice(0, 160)
        units.push({ text: value, ...(heading ? { heading } : {}) })
      }
      text = ""
      style = ""
    }
  }
  return units
}

/** Slide files in the order the presentation shows them, so numbers match what the author sees. */
export async function orderedSlides(read: ReturnType<typeof createZipReader>) {
  const targets = new Map<string, string>()
  for (const token of xmlTokens(await read("ppt/_rels/presentation.xml.rels") ?? "")) {
    if (token.type === "open" && token.name === "Relationship") {
      targets.set(token.attributes.Id, token.attributes.Target.replace(/^\/?(?:ppt\/)?/, "ppt/"))
    }
  }
  const order: string[] = []
  for (const token of xmlTokens(await read("ppt/presentation.xml") ?? "")) {
    if (token.type === "open" && token.name === "p:sldId") {
      const target = targets.get(token.attributes["r:id"])
      if (target) order.push(target)
    }
  }
  return order
}

async function pptxUnits(bytes: Uint8Array): Promise<TextUnit[]> {
  const read = createZipReader(await openZip(bytes))
  const slides = await orderedSlides(read)
  if (!slides.length) throw new IngestError("Geçerli bir PPTX dosyası değil veya slayt içermiyor.")
  if (slides.length > KNOWLEDGE_LIMITS.pptxSlides) throw new IngestError(`PPTX en fazla ${KNOWLEDGE_LIMITS.pptxSlides} slayt olabilir.`)

  const units: TextUnit[] = []
  for (const [index, name] of slides.entries()) {
    const paragraphs: string[] = []
    let title = ""
    let text = ""
    let inText = false
    let titleShape = false
    for (const token of xmlTokens(await read(name) ?? "")) {
      if (token.type === "text") {
        if (inText) text += token.text
      } else if (token.type === "open") {
        if (token.name === "a:t") inText = !token.selfClosing
        else if (token.name === "a:br") text += "\n"
        else if (token.name === "p:ph") titleShape = /title/i.test(token.attributes.type ?? "")
      } else if (token.name === "a:t") {
        inText = false
      } else if (token.name === "a:p") {
        const value = text.trim()
        if (value) {
          paragraphs.push(value)
          if (titleShape && !title) title = value.slice(0, 160)
        }
        text = ""
      } else if (token.name === "p:sp") {
        titleShape = false
      }
    }
    if (paragraphs.length) {
      units.push({ text: paragraphs.join("\n"), slideNumber: index + 1, ...(title ? { heading: title } : {}) })
    }
  }
  return units
}

export function decodeText(bytes: Uint8Array) {
  if (bytes.includes(0)) throw new IngestError("Dosya metin dosyası gibi görünmüyor.")
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    try {
      // Older Turkish Windows files.
      return new TextDecoder("windows-1254").decode(bytes)
    } catch {
      throw new IngestError("Metin kodlaması okunamadı; dosyayı UTF-8 olarak kaydedin.")
    }
  }
}

function plainUnits(bytes: Uint8Array, markdown: boolean): TextUnit[] {
  const units: TextUnit[] = []
  let heading: string | undefined
  let paragraph: string[] = []
  let fenced = false
  const flush = () => {
    const text = paragraph.join("\n").trim()
    if (text) units.push({ text, ...(heading ? { heading } : {}) })
    paragraph = []
  }
  for (const line of decodeText(bytes).replace(/\r\n?/g, "\n").split("\n")) {
    if (markdown && /^\s*(```|~~~)/.test(line)) fenced = !fenced
    const title = markdown && !fenced ? line.match(/^#{1,6}\s+(.+?)\s*#*$/) : null
    if (title) {
      flush()
      heading = title[1].slice(0, 160)
      paragraph.push(title[1])
    } else if (!line.trim() && !fenced) {
      flush()
    } else {
      paragraph.push(line)
    }
  }
  flush()
  return units
}

export async function extractUnits(format: DocumentFormat, bytes: Uint8Array): Promise<TextUnit[]> {
  const units = format === "pdf" ? await pdfUnits(bytes)
    : format === "docx" ? await docxUnits(bytes)
      : format === "pptx" ? await pptxUnits(bytes)
        : plainUnits(bytes, format === "md")
  if (!units.length) throw new IngestError("Dosyada okunabilir metin bulunamadı.")
  if (units.reduce((total, unit) => total + unit.text.length, 0) > KNOWLEDGE_LIMITS.extractedCharacters) {
    throw new IngestError("Dosyadaki metin çok uzun; daha küçük parçalara bölüp yükleyin.")
  }
  return units
}
