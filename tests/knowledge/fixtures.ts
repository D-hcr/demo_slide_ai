/** Real files built in memory, and an in-memory Postgres with both migrations applied. */
import { readFileSync } from "node:fs"
import { crc32, deflateSync } from "node:zlib"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import JSZip from "jszip"
import * as schema from "../../db/schema"

export async function createTestDatabase(options: { knowledgeTables?: boolean } = {}) {
  const client = new PGlite()
  const migrations = ["0000_pretty_hellcat.sql", ...(options.knowledgeTables === false ? [] : ["0001_workspace_knowledge.sql"])]
  for (const name of migrations) {
    const sqlText = readFileSync(new URL(`../../drizzle/${name}`, import.meta.url), "utf8")
    for (const statement of sqlText.split("--> statement-breakpoint")) await client.exec(statement)
  }
  return { db: drizzle(client, { schema }), schema, client }
}

/** A page is its text, or text with one embedded picture of a single shade. */
export type PdfPage = string | { text: string; image: { width: number; height: number; shade: number } }

export function pdf(pages: PdfPage[]) {
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]
  const images: string[] = []
  pages.forEach((page, index) => {
    const { text, image } = typeof page === "string" ? { text: page, image: undefined } : page
    let content = `BT /F1 12 Tf 20 700 Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET`
    let pictures = ""
    if (image) {
      // Picture objects follow all the pages.
      pictures = ` /XObject << /Im0 ${4 + pages.length * 2 + images.length} 0 R >>`
      const data = `${Buffer.alloc(image.width * image.height * 3, image.shade).toString("hex")}>`
      images.push(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${data.length} >>\nstream\n${data}\nendstream`)
      content += " q 300 0 0 200 50 300 cm /Im0 Do Q"
    }
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >>${pictures} >> /Contents ${5 + index * 2} 0 R >>`)
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  })
  objects.push(...images)
  let body = "%PDF-1.4\n"
  const offsets = objects.map((object, index) => {
    const offset = body.length
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new Uint8Array(Buffer.from(body, "latin1"))
}

const zip = async (files: Record<string, string | Uint8Array>) => {
  const archive = new JSZip()
  for (const [name, content] of Object.entries(files)) archive.file(name, content)
  return archive.generateAsync({ type: "uint8array" })
}

export function docx(paragraphs: Array<{ text: string; heading?: boolean }>) {
  const body = paragraphs.map((paragraph) =>
    `<w:p>${paragraph.heading ? '<w:pPr><w:pStyle w:val="Balk1"/></w:pPr>' : ""}<w:r><w:t>${paragraph.text}</w:t></w:r></w:p>`).join("")
  return zip({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": `<w:document><w:body>${body}</w:body></w:document>`,
    "word/styles.xml": '<w:styles><w:style w:styleId="Balk1"><w:name w:val="heading 1"/></w:style></w:styles>',
  })
}

/** `slides` are listed in presentation order; their part numbers are reversed on purpose. */
export function pptx(slides: Array<{ title: string; body: string; image?: Uint8Array }>) {
  const part = (index: number) => slides.length - index
  return zip({
    "[Content_Types].xml": "<Types/>",
    "ppt/presentation.xml": `<p:presentation><p:sldIdLst>${slides.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index}"/>`).join("")}</p:sldIdLst></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": `<Relationships>${slides.map((_, index) => `<Relationship Id="rId${index}" Target="slides/slide${part(index)}.xml"/>`).join("")}</Relationships>`,
    ...Object.fromEntries(slides.flatMap((slide, index): Array<[string, string | Uint8Array]> => slide.image ? [
      [`ppt/media/image${index + 1}.png`, slide.image],
      [`ppt/slides/_rels/slide${part(index)}.xml.rels`,
        `<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${index + 1}.png"/></Relationships>`],
    ] : [])),
    ...Object.fromEntries(slides.map((slide, index) => [`ppt/slides/slide${part(index)}.xml`,
      `<p:sld><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${slide.title}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:txBody><a:p><a:r><a:t>${slide.body}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`])),
  })
}

export function png(width = 320, height = 200) {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const named = Buffer.concat([Buffer.from(type, "latin1"), data])
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc32(named))
    return Buffer.concat([head, named, tail])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc((width * 3 + 1) * height))),
    chunk("IEND", Buffer.alloc(0)),
  ]))
}
