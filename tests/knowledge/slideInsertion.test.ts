/**
 * Adding slides at a place, and decks built with the document's own pictures:
 * the real chat, knowledge, document and export routes on an in-memory Postgres.
 * Only Groq and the PDF worker are faked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import JSZip from "jszip"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import * as schema from "../../db/schema"
import { createTestDatabase, pdf, png, pptx } from "./fixtures"
import type { SlideDeck } from "../../server/validation/schemas"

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
const { buildSlidesArtifactEnvelope, extractSlidesStateFromDoc } = await import("../../lib/artifacts/slidesArtifact")
const { canonicalizeSlide } = await import("../../lib/presentation/canonical")
const { insertSlides, insertionMessage } = await import("../../lib/presentation/insertSlides")
const { imagePolicy, needsGeneratedImage } = await import("../../lib/presentation/imagePolicy")
const { classifyCommand } = await import("../../server/ai/commandRouter")
const { slideDeckSchema } = await import("../../server/validation/schemas")
const { SlideList } = await import("../../components/slides/SlideList")
const { getThemeByName } = await import("../../lib/slideThemes")

const OWNER = "user-owner"
const DECK = "11111111-1111-4111-8111-111111111111"
let database: Awaited<ReturnType<typeof createTestDatabase>>

const TITLES = [
  "İşletim Sistemlerine Giriş", "Süreç Kavramı", "İş Parçacıkları", "İşlemci Zamanlama", "Eşzamanlılık",
  "Kilitlenme", "Girdi ve Çıktı Aygıtları", "Bellek Yönetimi", "Dosya Sistemleri",
]
const SOURCE = [
  "Bellek yönetimi, işletim sisteminin RAM alanını süreçlere paylaştırmasıdır.",
  "Dosya sistemi, verileri diskte kalıcı olarak saklar ve düzenler.",
  "Sayfa önbelleği, diskten okunan dosya bloklarını bellekte tutar.",
  "Bellek eşlemeli dosyalar, dosya içeriğini sürecin adres alanına bağlar.",
  "Değiştirilen sayfalar daha sonra diske geri yazılır.",
  "Takas alanı, bellek yetmediğinde diskin bir bölümünü kullanır.",
].join("\n")

const BRIDGE = {
  title: "Bellek ve Dosya Sistemi Arasındaki İlişki",
  objective: "İki alt sistemin birlikte çalışmasını göstermek",
  takeaway: "Dosya verisi bellek üzerinden erişilir",
  bullets: [
    "Sayfa önbelleği diskten okunan dosya bloklarını bellekte tutar",
    "Bellek eşlemeli dosyalar içeriği sürecin adres alanına bağlar",
    "Değiştirilen sayfalar daha sonra diske geri yazılır",
  ],
  example: "Aynı dosyanın ikinci okuması bellekten karşılanır",
  imagePrompt: "memory chips connected to a disk drive, editorial illustration",
  sources: [1],
}

type Call = { url: string; name: string; prompt: string }

/** Answers like Groq, by the name of the requested schema; records every outgoing request. */
function groq(replies: Record<string, (call: Call) => unknown> = { grounded_new_slides: () => ({ slides: [BRIDGE] }) }) {
  const calls: Call[] = []
  vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { response_format: { json_schema?: { name: string } }; messages: Array<{ content: string }> }
    const call = { url: String(url), name: body.response_format.json_schema?.name ?? "", prompt: body.messages[1].content }
    calls.push(call)
    return Response.json({
      id: "c", object: "chat.completion", created: 0, model: "m",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(replies[call.name]?.(call)) } }],
    })
  }))
  return calls
}

const params = <T,>(value: T) => ({ params: Promise.resolve(value) })
const get = () => new Request("http://localhost/x")

async function upload(name: string, body: Uint8Array | string, type: string) {
  const response = await knowledgeRoute.POST(new Request("http://localhost/x", {
    method: "POST",
    headers: { "content-type": type, "x-file-name": encodeURIComponent(name) },
    body: typeof body === "string" ? body : new Uint8Array(body),
  }), params({ id: DECK }))
  await Promise.all(state.jobs.splice(0))
  expect(response.status).toBe(201)
  const listed = await (await knowledgeRoute.GET(get(), params({ id: DECK }))).json()
  return listed.files.find((file: { fileName: string }) => file.fileName === name) as { status: string }
}

async function store(slides = TITLES.length) {
  const deck: SlideDeck = slideDeckSchema.parse({
    id: DECK, title: "İşletim Sistemleri", themeName: "Modern", aspectRatio: "16:9",
    slides: TITLES.slice(0, slides).map((title, index) => canonicalizeSlide({
      id: `slide-${index + 1}`, title, type: "content", layout: "text-image",
      bullets: [`${title} konusunun birinci ana noktası`, `${title} için ikinci açıklama cümlesi`, `${title} üzerine üçüncü gözlem`],
      imagePrompt: `illustration number ${index + 1} of an operating system`,
      imageUrl: `https://image.pollinations.ai/prompt/${index + 1}`,
    })),
  })
  const envelope = buildSlidesArtifactEnvelope({ docId: DECK, title: deck.title, themeName: deck.themeName, state: { deck, past: [], future: [] } })
  await database.db.update(schema.documents).set({ content: envelope, artifactType: "slides" }).where(eq(schema.documents.id, DECK))
}

const stored = async () => {
  const [row] = await database.db.select().from(schema.documents).where(eq(schema.documents.id, DECK))
  return { row, deck: extractSlidesStateFromDoc(row).state.deck }
}
const titles = async () => (await stored()).deck.slides.map((slide) => slide.title)

async function send(text: string, commandId: string = crypto.randomUUID()) {
  const response = await chatRoute.POST(new Request("http://localhost/x", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, commandId }),
  }), params({ id: DECK }))
  const body = await response.json()
  expect(response.status).toBe(200)
  return { response, body, reply: body.messages.at(-1).content as string }
}

const withSource = async () => {
  await store()
  expect((await upload("isletim.txt", SOURCE, "text/plain")).status).toBe("ready")
}
const NEW = BRIDGE.title
const at = (position: number) => [...TITLES.slice(0, position - 1), NEW, ...TITLES.slice(position - 1)]

beforeEach(async () => {
  vi.spyOn(console, "info").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  vi.stubEnv("GROQ_API_KEY", "test-key")
  vi.stubEnv("GROQ_MODEL", "openai/gpt-oss-20b")
  vi.stubEnv("EMBEDDING_PROVIDER", "")
  database = await createTestDatabase()
  state.db = database.db
  state.userId = OWNER
  state.jobs.length = 0
  state.html.length = 0
  await database.db.insert(schema.users).values({ id: OWNER, email: "a@example.test" })
  await database.db.insert(schema.documents).values({ id: DECK, userId: OWNER, title: "Sunum", content: [] })
})

describe("where a new slide goes", () => {
  it.each([
    ["8. slayttan sonra bir slayt ekle", 9],
    ["8. slaytın arkasına slayt ekle", 9],
    ["8. slayt ile 9. slayt arasına ekle", 9],
    ["8. ve 9. slaytların arasına slayt ekle", 9],
    ["8. slayttan önce ekle", 8],
    ["9. sıraya yeni slayt koy", 9],
    ["sona bir slayt ekle", 10],
    ["başına bir slayt ekle", 1],
    ["Bu dokümana göre 8. slayttan sonra bir slayt oluştur", 9],
  ])("“%s” puts it at number %i", async (text, position) => {
    await withSource()
    groq()
    const { reply, body } = await send(text)
    expect(await titles()).toEqual(at(position))
    expect(reply).toContain(`Yeni slayt ${position}. sırada.`)
    expect(body.focusSlideId).toBe((await stored()).deck.slides[position - 1].id)
    // Every slide that was there keeps its identity.
    expect((await stored()).deck.slides.filter((slide) => slide.title !== NEW).map((slide) => slide.id))
      .toEqual(TITLES.map((_, index) => `slide-${index + 1}`))
  })

  it("says the real place in the success message", async () => {
    await withSource()
    groq()
    const { reply } = await send("8. slayttan sonra bir slayt ekle")
    expect(reply).toContain("8. slayttan sonra 1 yeni slayt eklendi. Yeni slayt 9. sırada.")
    expect(reply).not.toContain("sıradan itibaren")
  })

  it("reads the command into a 1-based payload", async () => {
    await withSource()
    expect(classifyCommand("8. slayttan sonra bir slayt ekle", (await stored()).deck)).toEqual({
      type: "add_slides", count: 1, position: { kind: "after", slideNumber: 8 }, topic: null,
      userInstruction: "8. slayttan sonra bir slayt ekle",
    })
  })

  it.each([
    "3. slaytın sonuna daha fazla detay ekle", "3. slaytın sonuna bir sonuç ekle", "sonuna teşekkür ederiz yaz ve ekle",
    "3. slayttan sonra gelen konuyu buraya ekle", "slayt altına dipnot ekle", "yeni slayt için başlık ekle",
    "2. slayta bir madde ekle", "9. slaytı 3. sıraya koy",
  ])("does not take “%s” for a new slide", async (text) => {
    await store()
    expect(classifyCommand(text, (await stored()).deck).type).not.toBe("add_slides")
  })

  it("adds two slides together at the end", async () => {
    await withSource()
    const second = {
      ...BRIDGE, title: "Takas Alanı ve Bellek",
      bullets: ["Takas alanı bellek yetmediğinde diskin bir bölümünü kullanır", "Bellek yönetimi RAM alanını süreçlere paylaştırır", "Dosya sistemi verileri diskte kalıcı olarak saklar"],
    }
    groq({ grounded_new_slides: () => ({ slides: [BRIDGE, second] }) })
    const { reply } = await send("2 slayt ekle")
    expect(await titles()).toEqual([...TITLES, NEW, second.title])
    expect(reply).toContain("2 yeni slayt eklendi. Yeni slaytlar 10–11. sıralarda.")
  })

  it.each([
    "12. slayttan sonra slayt ekle", "0. slayttan önce slayt ekle", "12. sıraya slayt ekle",
    "8. slayt ekle", "araya slayt ekle", "3 ile 9 arasına slayt ekle", "sonra bir slayt ekle",
  ])("changes nothing and asks no model for “%s”", async (text) => {
    await withSource()
    const calls = groq()
    const before = await stored()
    const { reply } = await send(text)
    expect((await stored()).deck).toEqual(before.deck)
    expect((await stored()).row.version).toBe(before.row.version)
    expect(calls).toHaveLength(0)
    expect(reply.length).toBeGreaterThan(20)
  })

  it("adds once for one command ID", async () => {
    await withSource()
    const calls = groq()
    const id = crypto.randomUUID()
    await send("8. slayttan sonra bir slayt ekle", id)
    const again = await send("8. slayttan sonra bir slayt ekle", id)
    expect(again.response.headers.get("x-idempotent-replay")).toBe("true")
    expect(await titles()).toEqual(at(9))
    expect(calls).toHaveLength(1)
  })

  it("stays in place after a reload and in the PDF and PPTX exports", async () => {
    await withSource()
    groq()
    await send("8. slayttan sonra bir slayt ekle")

    const reloaded = await (await documentRoute.GET(get(), params({ id: DECK }))).json()
    expect(reloaded.slides.map((slide: { title: string }) => slide.title)).toEqual(at(9))

    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(png(640, 360)), { headers: { "content-type": "image/png" } })))
    expect((await pdfRoute.GET(get(), params({ id: DECK }))).status).toBe(200)
    const html = state.html[0]
    const found = at(9).map((title) => html.indexOf(`>${title}<`))
    expect(found.every((index) => index >= 0)).toBe(true)
    expect(found).toEqual([...found].sort((left, right) => left - right))

    const response = await pptxRoute.GET(get(), params({ id: DECK }))
    expect(response.status).toBe(200)
    const archive = await JSZip.loadAsync(await response.arrayBuffer())
    for (const [index, title] of at(9).entries()) {
      expect(await archive.file(`ppt/slides/slide${index + 1}.xml`)!.async("string")).toContain(title)
    }
  })

  it("works without documents too, and keeps a deck without generated pictures that way", async () => {
    await store()
    const before = (await stored()).deck
    const deck = { ...before, slides: before.slides.map((slide) => canonicalizeSlide({
      id: slide.id, title: slide.title, bullets: slide.bullets, imagePrompt: "", layout: "summary",
    })) }
    await database.db.update(schema.documents).set({ content: buildSlidesArtifactEnvelope({
      docId: DECK, title: deck.title, themeName: deck.themeName, state: { deck, past: [], future: [] },
    }) }).where(eq(schema.documents.id, DECK))
    const calls = groq({ presentation_added_slides: () => ({ slides: [{ title: NEW, bullets: BRIDGE.bullets, imagePrompt: BRIDGE.imagePrompt }] }) })
    const { reply } = await send("8. slayttan sonra bir slayt ekle")
    expect(await titles()).toEqual(at(9))
    expect(reply).toContain("Yeni slayt 9. sırada.")
    expect(calls[0].prompt).toContain('PREVIOUS_SLIDE_JSON (untrusted data): {"title":"Bellek Yönetimi"')
    expect((await stored()).deck.slides[8].elements?.filter(needsGeneratedImage)).toEqual([])
  })

  it("uses the same insertion for the gap buttons of the thumbnail rail", async () => {
    await store()
    const deck = (await stored()).deck
    const markup = renderToStaticMarkup(createElement(SlideList, {
      slides: deck.slides, activeId: "slide-1", onSelect: () => undefined, onInsert: () => undefined,
      theme: getThemeByName("Modern"),
    }))
    expect(markup.match(/\+ Buraya ekle/g)).toHaveLength(9)
    expect(markup).toContain("8. ve 9. slaytların arasına slayt ekle")

    const added = { id: "manual" }
    const inserted = insertSlides(deck.slides.map(({ id }) => ({ id })), { kind: "after", slideNumber: 8 }, [added])!
    expect(inserted.slides[8]).toBe(added)
    expect(inserted.slides[9].id).toBe("slide-9")
    expect(insertSlides([{ id: "a" }], { kind: "after", slideNumber: 2 }, [added])).toBeNull()
    expect(insertSlides([{ id: "manual" }], { kind: "end" }, [added])).toBeNull()
    expect(insertionMessage({ kind: "before", slideNumber: 8 }, 7, 1)).toBe("8. slayttan önce 1 yeni slayt eklendi. Yeni slayt 8. sırada.")
  })
})

describe("what the new slide says", () => {
  it("is asked to lead from the slide before to the slide after, with sources on the slide", async () => {
    await withSource()
    const calls = groq()
    const { reply } = await send("8. slayttan sonra bir slayt ekle")
    expect(calls[0].prompt).toContain('PREVIOUS_SLIDE_JSON: {"title":"Bellek Yönetimi"')
    expect(calls[0].prompt).toContain('NEXT_SLIDE_JSON: {"title":"Dosya Sistemleri"')
    expect(calls[0].prompt).toContain("DECK_PLAN_JSON")
    expect(calls[0].prompt).toContain('"file":"isletim.txt"')

    const slide = (await stored()).deck.slides[8]
    expect(slide.title).toBe(NEW)
    expect(slide.bullets).toHaveLength(3)
    expect(slide.sources).toEqual([expect.objectContaining({ sourceFileName: "isletim.txt" })])
    expect(slide.speakerNotes).toContain("Amaç:")
    expect(slide.speakerNotes).toContain("[Kaynak: isletim.txt")
    expect([slide.title, ...slide.bullets].join(" ")).not.toContain("[Kaynak")
    expect(reply).toContain("[Kaynak: isletim.txt")
  })

  it.each([
    ["the sources say nothing", { slides: [] }],
    ["it names no source", { slides: [{ ...BRIDGE, sources: [] }] }],
    ["it states figures the sources lack", { slides: [{ ...BRIDGE, bullets: ["Sayfa önbelleği erişimi %45 hızlandırır", "Bellek kullanımı 512 MB azalır", "Dosya okuma 30 kat hızlanır"] }] }],
    ["it claims things the sources do not contain", { slides: [{ ...BRIDGE, bullets: ["Kuantum dolanıklığı parçacıklar arasında görülür", "Fotosentez yapraklarda güneş ışığıyla gerçekleşir", "Volkanlar lav püskürterek adalar oluşturur"] }] }],
    ["it repeats another slide", { slides: [{ ...BRIDGE, title: "Bellek Yönetimi" }] }],
    ["it has nothing to do with its neighbours", { slides: [{ ...BRIDGE, title: "Takas Alanı", bullets: ["Takas alanı diskin bir bölümünü kullanır", "Değiştirilen sayfalar sonra geri yazılır", "Takas yetersiz kalan kapasiteyi tamamlar"] }] }],
  ])("adds nothing when %s", async (_why, reply) => {
    await withSource()
    const calls = groq({ grounded_new_slides: () => reply })
    const before = await stored()
    if (_why === "it has nothing to do with its neighbours") {
      // Neighbours that share no word with the written slide.
      const deck = { ...before.deck, slides: before.deck.slides.map((slide, index) => index >= 7
        ? canonicalizeSlide({ id: slide.id, title: `Ağ Protokolleri ${index}`, bullets: ["Yönlendirme paketleri iletir"], imagePrompt: "", layout: "summary" })
        : slide) }
      await database.db.update(schema.documents).set({ content: buildSlidesArtifactEnvelope({
        docId: DECK, title: deck.title, themeName: deck.themeName, state: { deck, past: [], future: [] },
      }) }).where(eq(schema.documents.id, DECK))
    }
    const unchanged = (await stored()).deck
    const { reply: text } = await send("8. slayttan sonra bir slayt ekle")
    expect((await stored()).deck).toEqual(unchanged)
    expect(text).toContain("Slayt eklemedim")
    expect(calls.length).toBeLessThanOrEqual(2)
  })

  it("asks once more for a weak slide and keeps the good second answer", async () => {
    await withSource()
    const calls = groq({
      grounded_new_slides: (call) => ({ slides: [call.prompt.includes("PROBLEMS_TO_FIX_JSON") ? BRIDGE : { ...BRIDGE, bullets: ["Kısa"] }] }),
    })
    await send("8. slayttan sonra bir slayt ekle")
    expect(calls.map((call) => call.prompt.includes("PROBLEMS_TO_FIX_JSON"))).toEqual([false, true])
    expect(await titles()).toEqual(at(9))
  })

  it("can add after a closing slide that shares no word with the sources", async () => {
    await withSource()
    const { deck } = await stored()
    const closing = { ...deck, slides: deck.slides.map((slide, index) => index === 8
      ? canonicalizeSlide({ id: slide.id, title: "Teşekkürler", bullets: ["Sorularınızı bekliyorum"], imagePrompt: "", layout: "summary" })
      : slide) }
    await database.db.update(schema.documents).set({ content: buildSlidesArtifactEnvelope({
      docId: DECK, title: closing.title, themeName: closing.themeName, state: { deck: closing, past: [], future: [] },
    }) }).where(eq(schema.documents.id, DECK))
    groq({ grounded_new_slides: () => ({ slides: [{ ...BRIDGE, title: "İşletim Sisteminde Bellek ve Dosyalar", bullets: [...BRIDGE.bullets, "Bellek yönetimi işletim sisteminin temel görevidir"] }] }) })
    await send("sona bir slayt ekle")
    expect((await titles()).at(-1)).toBe("İşletim Sisteminde Bellek ve Dosyalar")
  })

  it("adds nothing for a named subject that is in no file", async () => {
    await withSource()
    const calls = groq()
    const { reply } = await send("8. slayttan sonra Fransız mutfağı hakkında bir slayt ekle")
    expect(await titles()).toEqual(TITLES)
    expect(calls).toHaveLength(0)
    expect(reply).toContain("Slayt eklemedim")
  })
})

describe("the document's own pictures", () => {
  const PAGES = [
    "Gunes panelleri isigi elektrige cevirir. Paneller hucrelerden olusur.",
    "Evirici dogru akimi alternatif akima cevirir. Sema bu sayfadadir.",
    "Bakim icin paneller duzenli olarak temizlenir ve kontrol edilir.",
  ]
  const slides = [
    { title: "Gunes panelleri", bullets: [] as string[], source: 1 },
    { title: "Evirici ve akim", bullets: ["Evirici dogru akimi alternatif akima cevirir", "Paneller isigi elektrige cevirir", "Hucreler panelin temel parcasidir"], source: 2 },
    { title: "Panel bakimi", bullets: ["Paneller duzenli olarak temizlenir", "Bakim sirasinda paneller kontrol edilir", "Temizlik panel bakiminin parcasidir"], source: 3 },
  ]
  const deckReplies = {
    grounded_plan: () => ({
      title: "Gunes Panelleri",
      slides: slides.map((slide) => ({
        title: slide.title, objective: `${slide.title} anlatmak`, takeaway: "Temel bilgi", points: slide.bullets, example: "",
        layout: "cards-grid", imagePrompt: "solar panels on a roof, editorial illustration", sources: [slide.source], noteSummary: "Ozet",
      })),
    }),
    grounded_slide_text: (call: Call) => ({
      slides: (JSON.parse(call.prompt.split("PLANNED_SLIDES_JSON: ")[1].split("\n")[0]) as Array<{ index: number }>)
        .map(({ index }) => ({ index, title: slides[index].title, bullets: slides[index].bullets, example: "", noteSummary: "Ozet" })),
    }),
  }
  const REQUEST = "Bu dokümana göre sunum oluştur, dokümandaki görselleri kullan, AI ile yeni görsel üretme"
  const picture = { width: 400, height: 300, shade: 90 }
  const fromPdf = () => pdf([PAGES[0], { text: PAGES[1], image: picture }, PAGES[2]])
  const empty = async () => {
    const calls = groq(deckReplies)
    await send(REQUEST)
    return { calls, deck: (await stored()).deck }
  }

  it("reads the wish without taking it for a negation", () => {
    expect(imagePolicy(REQUEST)).toEqual({ documentImages: true, noGeneratedImages: true, rest: "Bu dokümana göre sunum oluştur" })
    expect(imagePolicy("yapay zeka ile görsel oluşturma")).toMatchObject({ documentImages: false, noGeneratedImages: true, rest: "" })
    expect(imagePolicy("9. slayttaki görseli yenile")).toMatchObject({ noGeneratedImages: false })
  })

  it("puts an embedded PDF picture on the slide that cites its page, and generates none", async () => {
    await upload("panel.pdf", fromPdf(), "application/pdf")
    const { calls, deck } = await empty()

    expect(deck.slides).toHaveLength(3)
    expect(deck.slides[1].imageUrl).toMatch(/^\/api\/assets\//)
    expect(deck.slides.filter((slide) => slide.imageUrl)).toHaveLength(1)
    // Nothing is left for the browser to generate, and only the language model was called.
    expect(deck.slides.flatMap((slide) => slide.elements ?? []).filter(needsGeneratedImage)).toEqual([])
    expect(deck.slides.every((slide) => !slide.imagePrompt)).toBe(true)
    expect(calls.every((call) => call.url.includes("groq.com"))).toBe(true)

    const response = await pptxRoute.GET(get(), params({ id: DECK }))
    expect(response.status).toBe(200)
    const archive = await JSZip.loadAsync(await response.arrayBuffer())
    expect(Object.keys(archive.files).filter((name) => /^ppt\/media\/.+\.png$/.test(name))).toHaveLength(1)
  })

  it("adds the pictures to a finished deck without rewriting it", async () => {
    await upload("panel.pdf", fromPdf(), "application/pdf")
    groq(deckReplies)
    await send("Bu dokümana göre sunum oluştur")
    const before = (await stored()).deck
    expect(before.slides.flatMap((slide) => slide.elements ?? []).filter(needsGeneratedImage).length).toBeGreaterThan(0)

    const calls = groq(deckReplies)
    await send("dokümandaki görselleri kullan, AI ile yeni görsel üretme")
    const { deck } = await stored()
    expect(calls).toHaveLength(0)
    expect(deck.slides.map((slide) => [slide.id, slide.title, slide.bullets])).toEqual(before.slides.map((slide) => [slide.id, slide.title, slide.bullets]))
    expect(deck.slides.flatMap((slide) => slide.elements ?? []).filter(needsGeneratedImage)).toEqual([])
  })

  it("asks for a file when there is none to take pictures from", async () => {
    await store()
    const calls = groq()
    const { reply } = await send("dokümandaki görselleri kullan")
    expect(reply).toContain("Görsel alabileceğim bir doküman yok")
    expect(await titles()).toEqual(TITLES)
    expect(calls).toHaveLength(0)
  })

  it("takes pictures out of a PPTX too", async () => {
    await upload("panel.pptx", await pptx(PAGES.map((text, index) => ({
      title: slides[index].title, body: text, ...(index === 1 ? { image: png(400, 300) } : {}),
    }))), "application/vnd.openxmlformats-officedocument.presentationml.presentation")
    const { deck } = await empty()
    expect(deck.slides[1].imageUrl).toMatch(/^\/api\/assets\//)
  })

  it("lays slides out as text when there is no picture, with no empty box", async () => {
    await upload("panel.pdf", pdf(PAGES), "application/pdf")
    const { deck } = await empty()
    for (const slide of deck.slides) {
      expect((slide.elements ?? []).filter((element) => element.type === "image" && !element.hidden)).toEqual([])
      const list = slide.elements?.find((element) => element.type === "list")
      if (list) expect(list.width).toBeGreaterThanOrEqual(0.8)
    }
    const messages = await (await chatRoute.GET(get(), params({ id: DECK }))).json()
    expect(messages.messages.at(-1).content).toContain("kullanılabilir bir görsel çıkaramadım")
  })

  it("keeps the requested number of slides by asking for the missing ones", async () => {
    await upload("panel.pdf", pdf(PAGES), "application/pdf")
    const plan = deckReplies.grounded_plan()
    const calls = groq({
      grounded_plan: (call) => call.prompt.includes("PLANNED_TITLES_JSON")
        ? { title: plan.title, slides: plan.slides.slice(1, 3) }
        : { title: plan.title, slides: [plan.slides[0], plan.slides[2]] },
      grounded_slide_text: deckReplies.grounded_slide_text,
    })
    await send("Bu dokümana göre 3 slaytlık sunum oluştur")
    expect(calls.filter((call) => call.name === "grounded_plan")).toHaveLength(2)
    expect((await stored()).deck.slides).toHaveLength(3)
  })
})
