/**
 * Pictures after a presentation exists, and source labels staying out of slide
 * text: the real upload, chat, save and export routes on an in-memory Postgres.
 * Only Groq and the PDF worker are faked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import JSZip from "jszip"
import * as schema from "../../db/schema"
import { createTestDatabase, pdf, png } from "./fixtures"
import type { Slide, SlideDeck } from "../../server/validation/schemas"

const state = vi.hoisted(() => ({ db: null as unknown, userId: null as string | null, jobs: [] as Promise<unknown>[], html: [] as string[] }))

vi.mock("@/db", async () => ({
  schema: await import("../../db/schema"),
  get db() { return state.db },
}))
vi.mock("@/lib/auth", () => ({ auth: async () => state.userId ? { user: { id: state.userId } } : null }))
vi.mock("next/server", async (original) => ({
  ...await original<typeof import("next/server")>(),
  after: (task: () => Promise<unknown>) => { state.jobs.push(task()) },
}))
vi.mock("@/lib/export/pdfRuntime", () => ({
  resolvePdfRendererTarget: async () => ({ kind: "local", url: "http://127.0.0.1:1/render", token: "t".repeat(24) }),
}))
vi.mock("@/lib/export/pdfClient", async (original) => ({
  ...await original<typeof import("../../lib/export/pdfClient")>(),
  renderPdfViaWorker: async ({ html }: { html: string }) => { state.html.push(html); return Buffer.from("%PDF-1.7 test") },
}))

const chatRoute = await import("../../app/api/documents/[id]/chat/route")
const documentRoute = await import("../../app/api/documents/[id]/route")
const knowledgeRoute = await import("../../app/api/documents/[id]/knowledge/route")
const pdfRoute = await import("../../app/api/documents/[id]/export/pdf/route")
const pptxRoute = await import("../../app/api/documents/[id]/export/pptx/route")
const regenerateRoute = await import("../../app/api/slides/regenerate/route")
const { buildSlidesArtifactEnvelope, extractSlidesStateFromDoc } = await import("../../lib/artifacts/slidesArtifact")
const { buildDocumentUpdatePayload, canonicalizeSlide, synchronizeSlideElements } = await import("../../lib/presentation/canonical")
const { changeSlideLayout, hideSlidePicture, movePictureLayer, putGeneratedPicture, removeSlideImage, setSlideImage, showSlidePicture } = await import("../../lib/presentation/slideEdits")
const { imagePolicy, needsGeneratedImage } = await import("../../lib/presentation/imagePolicy")
const { resolveSlideVisuals } = await import("../../lib/presentation/theming")
const { stripCitations } = await import("../../lib/knowledge/shared")
const { classifyCommand } = await import("../../server/ai/commandRouter")
const { slideDeckSchema } = await import("../../server/validation/schemas")
const { getThemeByName } = await import("../../lib/slideThemes")

const OWNER = "user-owner"
const DECK = "11111111-1111-4111-8111-111111111111"
const AI = (n: number) => `https://image.pollinations.ai/prompt/${n}`
let database: Awaited<ReturnType<typeof createTestDatabase>>

const params = <T,>(value: T) => ({ params: Promise.resolve(value) })

async function post(name: string, body: Uint8Array | string, type: string) {
  const response = await knowledgeRoute.POST(new Request("http://localhost/x", {
    method: "POST",
    headers: { "content-type": type, "x-file-name": encodeURIComponent(name) },
    body: typeof body === "string" ? body : new Uint8Array(body),
  }), params({ id: DECK }))
  await Promise.all(state.jobs.splice(0))
  return { status: response.status, body: await response.json() }
}

type Asset = { id: string; url: string; fileName: string }
async function picture(name = "foto.png", width = 640, height = 360) {
  const result = await post(name, png(width, height), "image/png")
  expect(result.status).toBe(201)
  return result.body.file as Asset
}

const base = (number: number, patch: Partial<Slide> = {}) => canonicalizeSlide({
  id: `slide-${number}`, title: `Konu ${number}`, type: "content", layout: "text-image",
  bullets: [`Konu ${number} için birinci madde`, `Konu ${number} için ikinci madde`],
  imagePrompt: `illustration number ${number}`, imageUrl: AI(number), ...patch,
})

async function store(slides: Slide[] = Array.from({ length: 9 }, (_, index) => base(index + 1))) {
  const deck: SlideDeck = slideDeckSchema.parse({ id: DECK, title: "Sunum", themeName: "Modern", aspectRatio: "16:9", slides })
  const envelope = buildSlidesArtifactEnvelope({ docId: DECK, title: deck.title, themeName: deck.themeName, state: { deck, past: [], future: [] } })
  await database.db.update(schema.documents).set({ content: envelope, artifactType: "slides" }).where(eq(schema.documents.id, DECK))
}

/** What the editor gets when the page is loaded again. */
async function reload() {
  const response = await documentRoute.GET(new Request("http://localhost/x"), params({ id: DECK }))
  expect(response.status).toBe(200)
  const [row] = await database.db.select().from(schema.documents).where(eq(schema.documents.id, DECK))
  return { version: row.version, deck: extractSlidesStateFromDoc(row).state.deck }
}
const slide = async (number: number) => (await reload()).deck.slides[number - 1]
const urls = (value: Slide) => value.elements!.filter((element) => element.type === "image" && !element.hidden).map((element) => element.imageUrl)

/** The editor's autosave. */
async function save(deck: SlideDeck, version: number) {
  const response = await documentRoute.PATCH(new Request("http://localhost/x", {
    method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify(buildDocumentUpdatePayload(deck, version)),
  }), params({ id: DECK }))
  expect(response.status).toBe(200)
}

async function send(text: string, extra: { imageId?: string; activeSlideId?: string } = {}) {
  const response = await chatRoute.POST(new Request("http://localhost/x", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, commandId: crypto.randomUUID(), ...extra }),
  }), params({ id: DECK }))
  const body = await response.json()
  expect(response.status).toBe(200)
  return { body, reply: body.messages.at(-1).content as string }
}

/** Answers like Groq by schema name; records every outgoing request. */
function groq(replies: Record<string, () => unknown> = {}) {
  const calls: string[] = []
  vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
    calls.push(String(url))
    const request = JSON.parse(String(init?.body)) as { response_format: { json_schema?: { name: string } } }
    return Response.json({
      id: "c", object: "chat.completion", created: 0, model: "m",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(replies[request.response_format.json_schema?.name ?? ""]?.()) } }],
    })
  }))
  return calls
}

async function exportPdf() {
  state.html.length = 0
  expect((await pdfRoute.GET(new Request("http://localhost/x"), params({ id: DECK }))).status).toBe(200)
  return state.html[0].split("<section").slice(1)
}

async function exportPptx() {
  const response = await pptxRoute.GET(new Request("http://localhost/x"), params({ id: DECK }))
  expect(response.status).toBe(200)
  const zip = await JSZip.loadAsync(Buffer.from(await response.arrayBuffer()))
  const media = await Promise.all(Object.keys(zip.files).filter((name) => /^ppt\/media\/.+/.test(name)).map((name) => zip.file(name)!.async("uint8array")))
  const xml = (number: number) => zip.file(`ppt/slides/slide${number}.xml`)!.async("string")
  return { media, xml }
}

beforeEach(async () => {
  vi.spyOn(console, "info").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  vi.stubEnv("GROQ_API_KEY", "test-key")
  vi.stubEnv("GROQ_MODEL", "openai/gpt-oss-20b")
  vi.stubEnv("EMBEDDING_PROVIDER", "")
  // The exports only fetch from allowed hosts; a fake picture there cannot be read, like a broken one.
  vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 500 })))
  database = await createTestDatabase()
  state.db = database.db
  state.userId = OWNER
  state.jobs.length = 0
  state.html.length = 0
  await database.db.insert(schema.users).values({ id: OWNER, email: "a@example.test" })
  await database.db.insert(schema.documents).values({ id: DECK, userId: OWNER, title: "Sunum", content: [] })
})

describe("before the presentation exists", () => {
  it("refuses a picture upload and changes nothing", async () => {
    const result = await post("foto.png", png(), "image/png")
    expect(result.status).toBe(409)
    expect(result.body.error.message).toBe("Görsel eklemek için önce sunumu oluşturun.")
    const files = await (await knowledgeRoute.GET(new Request("http://localhost/x"), params({ id: DECK }))).json()
    expect(files.files).toEqual([])
  })

  it("answers a chat request to place a picture with the same reason", async () => {
    groq()
    const { reply, body } = await send("5. slayta bu görseli ekle")
    expect(reply).toBe("Görsel eklemek için önce sunumu oluşturun.")
    expect(body.deck.slides).toEqual([])
  })
})

describe("the picture commands", () => {
  const deck = () => slideDeckSchema.parse({ id: DECK, title: "S", themeName: "Modern", aspectRatio: "16:9", slides: Array.from({ length: 9 }, (_, index) => base(index + 1)) })

  it.each([
    ["5. slayta bu görseli ekle", "slide-5"],
    ["Bu görseli 3. slayta koy", "slide-3"],
    ["Seçili slayta görsel ekle", "slide-2"],
    ["5. slayta görsel ekle", "slide-5"],
  ])("reads “%s”", (text, slideId) => {
    expect(classifyCommand(text, deck(), { activeSlideId: "slide-2" })).toEqual({ type: "attach_slide_image", slideId })
  })

  it("keeps the other picture intents and new slides apart", () => {
    const read = (text: string) => classifyCommand(text, deck(), { activeSlideId: "slide-2" }).type
    expect(read("9. slayttaki görseli kaldır")).toBe("remove_slide_image")
    expect(read("7. slayttaki görseli değiştir")).toBe("regenerate_slide_image")
    expect(read("sonuna görsel içeren bir slayt ekle")).toBe("add_slides")
    expect(read("bu görseli ekle")).toBe("none")
    expect(read("12. slayta bu görseli ekle")).toBe("none")
    expect(read("9. slayttaki görseli geri getir")).toBe("none")
  })

  it("puts the picture on the named slide, keeps the one there and survives a reload", async () => {
    await store()
    const asset = await picture()
    const calls = groq()
    const { reply } = await send("5. slayta görsel ekle")
    expect(reply).toContain("5. slayta ekledim")
    const fifth = await slide(5)
    expect(urls(fifth)).toEqual([AI(5), asset.url])
    expect(fifth.elements!.find((element) => element.imageUrl === asset.url)!.imageSource).toEqual({ type: "user-uploaded" })
    // Saved under that slide's ID, in this presentation, and on no other slide.
    expect(fifth.id).toBe("slide-5")
    const [record] = (await database.db.select().from(schema.knowledgeDocuments))
    expect([record.id, record.documentId]).toEqual([asset.id, DECK])
    expect((await reload()).deck.slides.filter((item) => urls(item).includes(asset.url)).map((item) => item.id)).toEqual(["slide-5"])
    expect(urls(await slide(4))).toEqual([AI(4)])
    expect(calls).toEqual([])
  })

  it("asks instead of guessing which slide or which picture", async () => {
    await store()
    const before = await reload()
    expect((await send("5. slayta görsel ekle")).reply).toContain("sohbete ekleyin")
    const first = await picture("bir.png", 640, 360)
    const second = await picture("iki.png", 600, 400)
    expect((await send("bu görseli ekle", { imageId: first.id })).reply).toContain("hangi slayta")
    expect((await send("5. slayta bu görseli ekle")).reply).toContain("2 görsel var")
    expect((await reload()).version).toBe(before.version)

    await send("Bu görseli 3. slayta koy", { imageId: second.id })
    expect(urls(await slide(3))).toEqual([AI(3), second.url])
    await send("Seçili slayta görsel ekle", { imageId: first.id, activeSlideId: "slide-2" })
    expect(urls(await slide(2))).toEqual([AI(2), first.url])
  })

  it("changes a picture with the attached one and never overwrites an uploaded one by itself", async () => {
    await store()
    const first = await picture("bir.png", 640, 360)
    await send("7. slayttaki görseli değiştir", { imageId: first.id })
    expect(urls(await slide(7))).toEqual([first.url])
    const { reply } = await send("7. slayttaki görseli değiştir")
    expect(reply).toContain("hiçbir değişiklik yapmadım")
    expect(urls(await slide(7))).toEqual([first.url])
    await send("9. slayttaki görseli kaldır")
    expect(urls(await slide(9))).toEqual([])
  })
})

describe("editing pictures in the editor", () => {
  const URL_A = "/api/assets/22222222-2222-4222-8222-222222222222"
  const images = (value: Slide) => value.elements!.filter((element) => element.type === "image")

  it("adds beside what is there, hides, brings back and reorders without losing any", () => {
    const start = base(1)
    const added = setSlideImage(start, URL_A, "foto.png", "new")!
    expect(images(added)).toHaveLength(2)
    // The first picture shares its column with the new one; it is otherwise the same picture.
    const identity = ({ id, imageUrl, imagePrompt, crop }: ReturnType<typeof images>[number]) => ({ id, imageUrl, imagePrompt, crop })
    expect(identity(images(added)[0])).toEqual(identity(images(start)[0]))
    expect(images(added)[0].y + images(added)[0].height).toBeLessThanOrEqual(images(added)[1].y)
    const hidden = hideSlidePicture(added, "new")!
    expect(images(hidden)[1]).toMatchObject({ hidden: true, imageUrl: URL_A })
    expect(showSlidePicture(hidden, "new")!.elements!.find((element) => element.id === "new")!.hidden).toBe(false)
    const front = movePictureLayer(added, images(added)[0].id, "front")
    const moved = images(front)[0]
    const others = (value: Slide) => value.elements!.filter((element) => element.id !== moved.id).map((element) => element.zIndex)
    expect(moved.zIndex).toBeGreaterThan(Math.max(...others(front)))
    const back = movePictureLayer(front, moved.id, "back")
    expect(images(back)[0].zIndex).toBeLessThan(Math.min(...others(back)))
    // A new layout and a newly written picture prompt keep the uploaded picture.
    expect(images(changeSlideLayout(added, "image-text")).map((element) => element.imageUrl)).toEqual([AI(1), URL_A])
    expect(images(synchronizeSlideElements(added, { ...added, imagePrompt: "new", imageUrl: undefined })).map((element) => element.imageUrl)).toEqual([undefined, URL_A])
  })

  it("lets the text use the room of a missing picture instead of drawing a box", () => {
    const theme = getThemeByName("Modern")
    const list = (value: Slide) => resolveSlideVisuals(value, theme).elements.find((element) => element.type === "list")!
    const pending = base(1, { imageUrl: undefined })
    const failed = base(1, { imageUrl: undefined, imagePrompt: "" })
    expect(list(pending).width).toBeCloseTo(0.42)
    expect(list(failed).width).toBeCloseTo(0.86)
    expect(list(removeSlideImage(base(1))!).width).toBeCloseTo(0.86)
    // Adding one later makes its place again.
    expect(list(setSlideImage(removeSlideImage(base(1))!, URL_A, "foto.png", "new")!).width).toBeLessThan(0.5)
  })
})

describe("exports", () => {
  it("contain the uploaded picture, also after the editor saved it and the page was reloaded", async () => {
    await store([base(1, { imageUrl: undefined, imagePrompt: "" }), base(2)])
    const asset = await picture()
    const { deck, version } = await reload()
    const added = setSlideImage(deck.slides[0], asset.url, asset.fileName, "client-new-picture")!
    await save({ ...deck, slides: [added, deck.slides[1]] }, version)
    expect(urls(await slide(1))).toEqual([asset.url])

    const bytes = png(640, 360)
    const [first] = await exportPdf()
    expect(first).toContain(`data:image/png;base64,${Buffer.from(bytes).toString("base64")}`)
    const { media } = await exportPptx()
    expect(media.some((item) => Buffer.from(item).equals(Buffer.from(bytes)))).toBe(true)
  })

  it("put the picture where the editor shows it", async () => {
    await store([base(1, { imageUrl: undefined, imagePrompt: "" }), base(2)])
    // The same shape as the box, so filling it needs no cropping.
    const asset = await picture("kutu.png", 460, 432)
    const { deck, version } = await reload()
    const added = setSlideImage(deck.slides[0], asset.url, asset.fileName, "client-new-picture")!
    await save({ ...deck, slides: [added, deck.slides[1]] }, version)
    const placed = (await slide(1)).elements!.find((element) => element.imageUrl === asset.url)!

    const [first] = await exportPdf()
    const style = /class="element imageElement" style="([^"]*)"/.exec(first)![1]
    expect(style).toContain(`left:${placed.x * 1280}px`)
    expect(style).toContain(`top:${placed.y * 720}px`)
    expect(style).toContain(`width:${placed.width * 1280}px`)

    const { xml } = await exportPptx()
    const [, x, y, cx, cy] = /<p:pic>[\s\S]*?<a:off x="(\d+)" y="(\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"/.exec(await xml(1))!
    const emu = (value: number, size: number) => value * size * 914_400
    expect(Math.abs(Number(x) - emu(placed.x, 13.333))).toBeLessThan(2_000)
    expect(Math.abs(Number(y) - emu(placed.y, 7.5))).toBeLessThan(2_000)
    expect(Math.abs(Number(cx) - emu(placed.width, 13.333))).toBeLessThan(2_000)
    expect(Math.abs(Number(cy) - emu(placed.height, 7.5))).toBeLessThan(2_000)
  })

  it("show several pictures where the editor put them, none over another", async () => {
    await store([base(1, { imageUrl: undefined, imagePrompt: "" }), base(2)])
    const asset = await picture("kutu.png", 460, 432)
    const { deck, version } = await reload()
    let three = deck.slides[0]
    for (const index of [1, 2, 3]) three = setSlideImage(three, asset.url, asset.fileName, `client-new-${index}`)!
    await save({ ...deck, slides: [three, deck.slides[1]] }, version)
    const placed = (await slide(1)).elements!.filter((element) => element.imageUrl === asset.url)
    expect(placed).toHaveLength(3)

    const [first] = await exportPdf()
    const styles = [...first.matchAll(/class="element imageElement" style="([^"]*)"/g)].map((match) => match[1])
    const { xml } = await exportPptx()
    const boxes = [...(await xml(1)).matchAll(/<a:off x="(\d+)" y="(\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"/g)]
      .map((match) => match.slice(1).map(Number))
    for (const element of placed) {
      expect(styles.some((style) => style.includes(`left:${element.x * 1280}px`) && style.includes(`top:${element.y * 720}px`))).toBe(true)
      // A picture is drawn at its own proportions inside the box, so look for one starting in it.
      const inside = boxes.filter(([x, y]) => x >= element.x * 13.333 * 914_400 - 2_000 && x < (element.x + element.width) * 13.333 * 914_400
        && y >= element.y * 7.5 * 914_400 - 2_000 && y < (element.y + element.height) * 7.5 * 914_400)
      expect(inside.length).toBeGreaterThan(0)
    }
    for (const [index, element] of placed.entries()) {
      for (const other of placed.slice(index + 1)) {
        expect(element.x + element.width <= other.x || other.x + other.width <= element.x
          || element.y + element.height <= other.y || other.y + other.height <= element.y).toBe(true)
      }
    }
  })

  it("leave no placeholder where a picture failed", async () => {
    // One picture was given up, one cannot be downloaded, one belongs to a deleted file.
    await store([
      base(1, { imageUrl: undefined, imagePrompt: "" }),
      base(2),
      base(3, { imageUrl: "/api/assets/33333333-3333-4333-8333-333333333333" }),
      base(4, { layout: "title-cover", type: "title", imageUrl: undefined, imagePrompt: "" }),
    ])
    const sections = await exportPdf()
    for (const section of sections) {
      expect(section).not.toContain("<img")
      expect(section).not.toContain("<svg")
      expect(section).not.toContain("imageFallback")
    }
    const { media, xml } = await exportPptx()
    expect(media).toEqual([])
    for (const number of [1, 2, 3, 4]) {
      expect(await xml(number)).not.toMatch(/<p:pic>|prst="(?:triangle|ellipse)"|Görsel/)
    }
    // The text of a side-by-side slide takes the whole width.
    expect(sections[1]).toContain("width:1100.8px")
  })
})

describe("a chat command on a slide with no room left", () => {
  it("changes nothing rather than laying a picture over the others", async () => {
    await store([base(1, { imageUrl: undefined, imagePrompt: "" }), base(2)])
    const asset = await picture()
    const { deck, version } = await reload()
    let full = deck.slides[0]
    for (const index of [1, 2, 3, 4, 5, 6]) full = setSlideImage(full, AI(index), "foto.png", `client-new-${index}`)!
    await save({ ...deck, slides: [full, deck.slides[1]] }, version)
    const before = await slide(1)
    groq()
    const { reply } = await send("1. slayta bu görseli ekle", { imageId: asset.id })
    expect(reply).toContain("koyacak yer yok")
    expect(await slide(1)).toEqual(before)
  })
})

describe("an AI picture instead of an uploaded one", () => {
  const post = async (action: string) => {
    const response = await documentRoute.POST(new Request("http://localhost/x", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }),
    }), params({ id: DECK }))
    expect(response.status).toBe(200)
  }

  it("is one edit that undo takes back", async () => {
    await store([base(1, { imageUrl: undefined, imagePrompt: "" }), base(2)])
    const asset = await picture()
    const loaded = await reload()
    await save({ ...loaded.deck, slides: [setSlideImage(loaded.deck.slides[0], asset.url, asset.fileName, "client-new-picture")!, loaded.deck.slides[1]] }, loaded.version)

    // This request asks for plain JSON, so it has no schema name to answer by.
    groq({ "": () => ({ imagePrompt: "memory chips, illustration" }) })
    const response = await regenerateRoute.POST(new Request("http://localhost/x", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ documentId: DECK, slideId: "slide-1", mode: "imagePrompt" }),
    }))
    expect(response.status).toBe(200)
    // The server only writes a new prompt; the uploaded picture is still there.
    expect(urls(await slide(1))).toEqual([asset.url])

    const current = await reload()
    const swapped = putGeneratedPicture(current.deck.slides[0], AI(99), current.deck.slides[0].imagePrompt, "client-new-ai")!
    await save({ ...current.deck, slides: [swapped, current.deck.slides[1]] }, current.version)
    expect(urls(await slide(1))).toEqual([AI(99)])

    await post("undo")
    const restored = await slide(1)
    expect(urls(restored)).toEqual([asset.url])
    expect(restored.elements!.find((element) => element.imageUrl === asset.url)!.imageSource).toEqual({ type: "user-uploaded" })
  })
})

describe("source labels", () => {
  it("are removed from text meant for a slide, and ordinary text is left alone", () => {
    expect(stripCitations("Bellek süreçlere paylaştırılır (source 1)")).toBe("Bellek süreçlere paylaştırılır")
    expect(stripCitations("Takas alanı kullanılır [Kaynak: ders.pdf, sayfa 3].")).toBe("Takas alanı kullanılır.")
    expect(stripCitations("Sayfalar diske yazılır source 2")).toBe("Sayfalar diske yazılır")
    expect(stripCitations("Önbellek hızlandırır (kaynak 1, 2).")).toBe("Önbellek hızlandırır.")
    expect(stripCitations("Disk erişimi yavaştır (isletim-sistemleri-ders-notlari.pdf, sayfa 12)")).toBe("Disk erişimi yavaştır")
    expect(stripCitations("Erişim yavaştır (Ders Notları 2024.pdf, sayfa 2)", ["Ders Notları 2024.pdf"])).toBe("Erişim yavaştır")
    for (const kept of ["Open source 3 projeden oluşur", "README.md dosyasını güncelleyin", "2024 yılında 3 sayfa rapor", "Üç kaynak kullanıldı"]) {
      expect(stripCitations(kept)).toBe(kept)
    }
  })

  it("stay out of the body and are kept in the chat answer, the notes and the slide data", async () => {
    // A new slide has to have something to do with its neighbours.
    await store([...Array.from({ length: 7 }, (_, index) => base(index + 1)), base(8, { title: "Bellek Yönetimi" }), base(9, { title: "Dosya Sistemleri" })])
    expect((await post("isletim.txt", "Sayfa önbelleği, diskten okunan dosya bloklarını bellekte tutar.\nBellek eşlemeli dosyalar, dosya içeriğini sürecin adres alanına bağlar.\nDeğiştirilen sayfalar daha sonra diske geri yazılır.", "text/plain")).status).toBe(201)
    groq({ grounded_new_slides: () => ({ slides: [{
      title: "Bellek ve Dosya Sistemi (source 1)",
      objective: "İki alt sistemi göstermek", takeaway: "Veri bellek üzerinden erişilir", example: "İkinci okuma bellekten karşılanır",
      bullets: [
        "Sayfa önbelleği diskten okunan dosya bloklarını bellekte tutar (source 1)",
        "Bellek eşlemeli dosyalar içeriği sürecin adres alanına bağlar [Kaynak: isletim.txt]",
        "Değiştirilen sayfalar daha sonra diske geri yazılır source 1",
      ],
      imagePrompt: "memory and disk, illustration", sources: [1],
    }] }) })
    const { reply } = await send("sona bir slayt ekle")
    const added = await slide(10)
    const body = [added.title, ...added.bullets, ...added.elements!.flatMap((element) => [element.text ?? "", ...(element.items ?? [])])].join("\n")
    expect(body).not.toMatch(/source|kaynak|isletim\.txt/i)
    expect(added.bullets).toHaveLength(3)
    expect(reply).toContain("[Kaynak: isletim.txt")
    expect(added.speakerNotes).toContain("[Kaynak: isletim.txt")
    expect(added.sources?.[0]).toMatchObject({ sourceFileName: "isletim.txt" })
  })

  it("are also removed from a slide saved before, when it was written from a file", () => {
    const sources = [{ sourceDocumentId: "f1", sourceFileName: "ders.pdf", sourcePage: 2 }]
    const cleaned = canonicalizeSlide({ id: "s", title: "T", bullets: ["Madde (source 1)"], imagePrompt: "", sources })
    expect(cleaned.bullets).toEqual(["Madde"])
    // Without sources the person's own words are not touched.
    expect(canonicalizeSlide({ id: "s", title: "T", bullets: ["Madde (source 1)"], imagePrompt: "" }).bullets).toEqual(["Madde (source 1)"])
  })
})

describe("pictures from the documents", () => {
  const WISH = "dokümandaki görselleri kullan, yeni AI görseli üretme"

  it("reads the wish without leaving a command behind", () => {
    expect(imagePolicy(WISH)).toEqual({ documentImages: true, noGeneratedImages: true, rest: "" })
  })

  it("places the extracted picture with its page, generating nothing and keeping what was there", async () => {
    await store()
    const file = await post("ders.pdf", pdf([
      "Bellek yonetimi islemlerin RAM alanini paylastirir.",
      { text: "Dosya sistemi verileri diskte saklar.", image: { width: 320, height: 240, shade: 90 } },
    ]), "application/pdf")
    const sources = [{ sourceDocumentId: file.body.file.id, sourceFileName: "ders.pdf", sourcePage: 2 }]
    const uploaded = await picture()
    await store([
      base(1, { imageUrl: undefined, sources }),
      setSlideImage(base(2, { imageUrl: undefined, imagePrompt: "" }), uploaded.url, uploaded.fileName, "own")!,
    ])
    const calls = groq()
    await send(WISH)
    const { deck } = await reload()
    const [placed] = deck.slides[0].elements!.filter((element) => element.type === "image" && !element.hidden)
    expect(placed.imageSource).toMatchObject({ type: "extracted-from-document", page: 2, sourceDocumentId: file.body.file.id })
    expect(deck.slides.flatMap((item) => item.elements!.filter(needsGeneratedImage))).toEqual([])
    expect(urls(deck.slides[1])).toEqual([uploaded.url])
    expect(calls).toEqual([])
    const listed = await (await knowledgeRoute.GET(new Request("http://localhost/x"), params({ id: DECK }))).json()
    expect(listed.files.filter((item: Asset) => /ders - sayfa 2\.png/.test(item.fileName))).toHaveLength(1)
  })
})
