/**
 * The chat-first flow end to end: the browser flow module against the real route
 * handlers and an in-memory Postgres. Only Groq and the PDF worker are faked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import JSZip from "jszip"
import * as schema from "../../db/schema"
import { createTestDatabase, docx, pdf, png, pptx } from "./fixtures"
import { validBatches, validPlan } from "../fixtures/presentation"
import { EMPTY_PRESENTATION_FORM, requestPresentation } from "../../lib/api/generation"
import type { QuickClient, SelectedFile } from "../../lib/api/quickCreate"

const state = vi.hoisted(() => ({ db: null as unknown, userId: null as string | null, jobs: [] as Promise<unknown>[] }))

vi.mock("@/db", async () => ({
  schema: await import("../../db/schema"),
  get db() { return state.db },
}))
vi.mock("@/lib/auth", () => ({ auth: async () => state.userId ? { user: { id: state.userId } } : null }))
vi.mock("next/server", async (original) => ({
  ...await original<typeof import("next/server")>(),
  after: (task: () => Promise<unknown>) => { state.jobs.push(task()) },
}))
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`redirect:${url}`) },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))
vi.mock("@/lib/export/pdfRuntime", () => ({
  resolvePdfRendererTarget: async () => ({ kind: "local", url: "http://127.0.0.1:1/render", token: "t".repeat(24) }),
}))
vi.mock("@/lib/export/pdfClient", async (original) => ({
  ...await original<typeof import("../../lib/export/pdfClient")>(),
  renderPdfViaWorker: async () => Buffer.from("%PDF-1.7 test"),
}))

const documentsRoute = await import("../../app/api/documents/route")
const documentRoute = await import("../../app/api/documents/[id]/route")
const chatRoute = await import("../../app/api/documents/[id]/chat/route")
const knowledgeRoute = await import("../../app/api/documents/[id]/knowledge/route")
const fileRoute = await import("../../app/api/documents/[id]/knowledge/[knowledgeId]/route")
const generateRoute = await import("../../app/api/generate/route")
const pdfRoute = await import("../../app/api/documents/[id]/export/pdf/route")
const pptxRoute = await import("../../app/api/documents/[id]/export/pptx/route")
const { listPresentations } = await import("../../server/documents/list")
const { hasUnsupportedNumber, requestSubject } = await import("../../server/knowledge/deck")
const { extractSlidesStateFromDoc } = await import("../../lib/artifacts/slidesArtifact")
const { buildQuickRequest, canSubmit, createFromChat, DEFAULT_SOURCE_PROMPT, modeLabel, selectFiles } = await import("../../lib/api/quickCreate")

const OWNER = "user-owner"
const OTHER = "user-other"
let database: Awaited<ReturnType<typeof createTestDatabase>>

const params = <T,>(value: T) => ({ params: Promise.resolve(value) })
const get = () => new Request("http://localhost/x")
const settle = () => Promise.all(state.jobs.splice(0))

const SOURCE = [
  "Güneş panelleri ışığı doğrudan elektriğe çevirir.",
  "Paneller yarı iletken hücrelerden oluşur.",
  "Eviriciler doğru akımı alternatif akıma dönüştürür.",
  "Panellerin verimi sıcaklık arttıkça azalır.",
  "Düzenli temizlik üretim kaybını önler.",
  "Kurulum öncesinde çatı yönü ve gölgelenme incelenir.",
  "Güney yönü kurulumda en yüksek üretimi sağlar.",
  "Bakım planı yılda 2 kez kontrol içerir.",
]

const TITLES = ["Güneş panellerine giriş", "Güneş panelleri nasıl çalışır", "Panel verimini etkileyenler", "Kurulum öncesi kontrol", "Özet: panel kararları"]
const BULLETS: Record<number, string[]> = {
  1: ["Paneller güneş ışığını doğrudan elektriğe çevirir", "Yarı iletken hücreler panelin temel parçasıdır", "Eviriciler doğru akımı alternatif akıma dönüştürür"],
  2: ["Sıcaklık arttıkça panellerin verimi belirgin biçimde azalır", "Düzenli temizlik toz kaynaklı üretim kaybını önler", "Gölgelenme çatıdaki panel üretimini doğrudan düşürür"],
  3: ["Çatının yönü kurulumdan önce mutlaka incelenir", "Güney yönü kurulumda en yüksek üretimi sağlar", "Bakım planı yılda 2 kez kontrol içerir"],
  4: ["Hücre ve evirici birlikte kullanılabilir elektrik üretir", "Verim için sıcaklık ile temizlik birlikte izlenmelidir", "Yön ve gölge analizi kurulum kararını belirler"],
}

type Call = { name: string; prompt: string }
type Written = { index: number; title: string; bullets: string[]; example: string; noteSummary: string }

const plannedIndexes = (prompt: string) =>
  (JSON.parse(prompt.split("PLANNED_SLIDES_JSON: ")[1].split("\n")[0]) as Array<{ index: number }>).map((slide) => slide.index)

const writtenSlide = (index: number): Written => ({
  index, title: TITLES[index], bullets: BULLETS[index], example: "Güney çatısı örneği", noteSummary: "Panel çalışma bilgileri",
})

const groundedPlan = () => ({
  title: "Güneş Panelleri",
  slides: TITLES.map((title, index) => ({
    title, objective: `${title} konusunu anlatmak`, takeaway: `${title} için temel çıkarım`,
    points: BULLETS[index] ?? [], example: "Güney çatısı örneği", layout: "text-image",
    imagePrompt: `rooftop solar panels scene number ${index + 1}, editorial illustration`, sources: [1], noteSummary: "Panel çalışma bilgileri",
  })),
})

/** Answers like Groq, by the name of the requested schema. */
function groq(overrides: Partial<Record<string, (call: Call) => unknown>> = {}) {
  const calls: Call[] = []
  let batch = 0
  const replies: Record<string, (call: Call) => unknown> = {
    presentation_plan: () => validPlan,
    presentation_slide_batch: () => validBatches[batch++],
    grounded_plan: groundedPlan,
    grounded_slide_text: (call) => ({ slides: plannedIndexes(call.prompt).map(writtenSlide) }),
    ...overrides,
  }
  vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { response_format: { json_schema?: { name: string } }; messages: Array<{ content: string }> }
    const call = { name: body.response_format.json_schema?.name ?? "", prompt: body.messages[1].content }
    calls.push(call)
    const reply = replies[call.name]?.(call)
    return Response.json({
      id: "c", object: "chat.completion", created: 0, model: "m",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: typeof reply === "string" ? reply : JSON.stringify(reply) } }],
    })
  }))
  return calls
}

/** The browser's calls, answered by the route handlers. */
const client: QuickClient = {
  async createDraft(prompt) {
    const response = await documentsRoute.POST(new Request("http://localhost/api/documents", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt }),
    }))
    return (await response.json()).id
  },
  async list(id) {
    const response = await knowledgeRoute.GET(get(), params({ id }))
    if (!response.ok) throw new Error("list failed")
    return (await response.json()).files
  },
  async upload(id, file, onProgress) {
    const response = await knowledgeRoute.POST(new Request("http://localhost/x", {
      method: "POST",
      headers: { "content-type": file.type || "application/octet-stream", "x-file-name": encodeURIComponent(file.name) },
      body: new Uint8Array(await file.arrayBuffer()),
    }), params({ id }))
    const body = await response.json()
    if (!response.ok) throw new Error(body.error.message)
    onProgress(100)
    return body.file
  },
  async remove(id, knowledgeId) {
    await fileRoute.DELETE(new Request("http://localhost/x", { method: "DELETE" }), params({ id, knowledgeId }))
  },
  generate: (request, options) => requestPresentation(request, {
    ...options,
    fetcher: (url, init) => generateRoute.POST(new Request(`http://localhost${String(url)}`, init)),
  }),
  pause: async () => { await settle() },
}

const textFile = (name: string, lines: string[] = SOURCE) => new File([lines.join("\n")], name, { type: "text/plain" })

async function create(prompt: string, picked: File[] = [], draftId: string | null = null) {
  const { files } = await selectFiles([], picked)
  const seen = new Map<string, string[]>()
  const stages: string[] = []
  let draft = draftId
  const request = buildQuickRequest(prompt, EMPTY_PRESENTATION_FORM, files.some((file) => file.kind === "document"))!
  const result = createFromChat({
    request, files, draftId, client, signal: new AbortController().signal,
    onDraft: (id) => { draft = id },
    onFile: (key, patch: Partial<SelectedFile>) => {
      const history = seen.get(key) ?? ["selected"]
      if (patch.status && history.at(-1) !== patch.status) history.push(patch.status)
      seen.set(key, history)
    },
    onStage: (stage) => stages.push(stage),
  })
  return { result, stages, statuses: () => [...seen.values()], draft: () => draft }
}

const stored = async (id: string) => {
  const [row] = await database.db.select().from(schema.documents).where(eq(schema.documents.id, id))
  return { row, deck: extractSlidesStateFromDoc(row).state.deck }
}
const allDocuments = () => database.db.select().from(schema.documents)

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
  await database.db.insert(schema.users).values([{ id: OWNER, email: "a@example.test" }, { id: OTHER, email: "b@example.test" }])
})

describe("what can be sent", () => {
  it("needs a prompt or a document, and fills in the default command for a document", () => {
    expect(canSubmit("   ", [])).toBe(false)
    expect(canSubmit("", [{ kind: "image" }])).toBe(false)
    expect(canSubmit("", [{ kind: "document" }])).toBe(true)
    expect(buildQuickRequest("  ", EMPTY_PRESENTATION_FORM, false)).toBeNull()
    expect(buildQuickRequest("", EMPTY_PRESENTATION_FORM, true)).toMatchObject({ topic: DEFAULT_SOURCE_PROMPT, language: "tr" })
    expect([modeLabel([]), modeLabel([{ kind: "image" }]), modeLabel([{ kind: "document" }])])
      .toEqual(["Genel bilgi modu", "Genel bilgi modu", "Kaynaklara dayalı mod"])
  })

  it("reads the slide count and language from the sentence", () => {
    expect(buildQuickRequest("Bu dokümana göre 10 slaytlık Türkçe sunum oluştur.", EMPTY_PRESENTATION_FORM, true))
      .toMatchObject({ slideCount: 10, language: "tr" })
    expect(buildQuickRequest("3 slayt İngilizce sunum: uzay", EMPTY_PRESENTATION_FORM, false))
      .toMatchObject({ slideCount: 5, language: "en" })
    expect(requestSubject("Bu dokümana göre 10 slaytlık Türkçe sunum oluştur.")).toBe("")
  })

  it("takes a file once and rejects what cannot be uploaded", async () => {
    const first = await selectFiles([], [textFile("a.txt"), textFile("kopya.txt"), new File(["x"], "a.exe")])
    expect(first.files.map((file) => file.file.name)).toEqual(["a.txt"])
    expect(first.problems).toEqual([expect.stringContaining("zaten eklendi"), expect.stringContaining("desteklenmiyor")])
    const big = await selectFiles(first.files, [new File([new Uint8Array(10 * 1024 * 1024 + 1)], "büyük.pdf")])
    expect(big.problems[0]).toContain("çok büyük")
  })

  it("creates nothing for an empty request", async () => {
    const response = await generateRoute.POST(new Request("http://localhost/api/generate", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic: " " }),
    }))
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(await allDocuments()).toHaveLength(0)
  })
})

describe("without files", () => {
  it("keeps the general generation and saves one presentation with its conversation", async () => {
    const calls = groq()
    const run = await create("Güneş Sistemi")
    const { id } = await run.result
    expect(run.stages).toEqual(["plan", "slides", "images"])
    expect(calls.map((call) => call.name)).toEqual(["presentation_plan", "presentation_slide_batch", "presentation_slide_batch", "presentation_slide_batch"])
    expect(await allDocuments()).toHaveLength(1)
    expect((await stored(id)).deck.slides).toHaveLength(8)
    const chat = await (await chatRoute.GET(get(), params({ id }))).json()
    expect(chat.messages.map((message: { role: string; content: string }) => [message.role, message.content.slice(0, 13)]))
      .toEqual([["user", "Güneş Sistemi"], ["assistant", "“Uzay Yolculu"]])
  })
})

describe("with pictures only", () => {
  it("needs a topic, keeps the general generation and puts the picture on a content slide", async () => {
    const calls = groq()
    const run = await create("Güneş Sistemi", [new File([new Uint8Array(png())], "gezegen.png", { type: "image/png" })])
    const { id } = await run.result
    expect(calls[0].name).toBe("presentation_plan")
    const { row, deck } = await stored(id)
    expect(row.artifactType).toBe("slides")
    expect(deck.slides[1].imageUrl).toMatch(/^\/api\/assets\//)
    expect(deck.slides[0].imageUrl).toBeUndefined()
  })
})

describe("from files", () => {
  it("uploads to a hidden draft, then turns it into a presentation with a source on every slide", async () => {
    const calls = groq()
    const run = await create("", [textFile("panel.txt")])
    const { id } = await run.result
    expect(id).toBe(run.draft())
    expect(run.stages).toEqual(["upload", "process", "plan", "slides", "images"])
    expect(run.statuses()).toEqual([["selected", "uploading", "processing", "ready"]])
    expect(calls.map((call) => call.name)).toEqual(["grounded_plan", "grounded_slide_text", "grounded_slide_text"])
    expect(calls[0].prompt).toContain('"file":"panel.txt"')

    const { row, deck } = await stored(id)
    expect(row.artifactType).toBe("slides")
    expect(deck.slides.map((slide) => slide.title)).toEqual(TITLES)
    for (const slide of deck.slides) {
      expect(slide.sources?.[0]).toMatchObject({ sourceFileName: "panel.txt" })
      expect(slide.speakerNotes).toContain("Kaynak özeti:")
      expect(slide.speakerNotes).toContain("[Kaynak: panel.txt")
      expect([slide.title, ...slide.bullets].join(" ")).not.toContain("[Kaynak")
    }
    for (const slide of deck.slides.slice(1)) {
      expect(slide.bullets.length).toBeGreaterThanOrEqual(3)
      expect(slide.bullets.length).toBeLessThanOrEqual(5)
    }

    // What a reload reads: the presentation, its sources and the cited answer.
    const reloaded = await (await documentRoute.GET(get(), params({ id }))).json()
    expect(reloaded.title).toBe("Güneş Panelleri")
    const chat = await (await chatRoute.GET(get(), params({ id }))).json()
    expect(chat.messages.at(-1).content).toContain("[Kaynak: panel.txt")
    expect((await listPresentations(OWNER)).map((item) => item.id)).toEqual([id])
  })

  it.each([
    ["rapor.pdf", async () => pdf(SOURCE.map((_, index) => `Solar panel fact number ${index + 1} about rooftop energy.`))],
    ["rapor.docx", async () => docx(SOURCE.map((text) => ({ text })))],
    ["rapor.pptx", async () => pptx([{ title: "Güneş panelleri", body: SOURCE.join(" ") }])],
  ])("generates from an uploaded %s", async (name, bytes) => {
    groq()
    const run = await create("", [new File([new Uint8Array(await bytes())], name)])
    const { deck } = await stored((await run.result).id)
    expect(deck.slides[0].sources?.[0].sourceFileName).toBe(name)
  })

  it("reads only the selected files of this request", async () => {
    const calls = groq()
    state.userId = OTHER
    await (await create("", [textFile("yabanci.txt", [...SOURCE, "Başkasının gizli panel bütçesi onaylandı."])])).result
    state.userId = OWNER
    await (await create("", [textFile("eski.txt", [...SOURCE, "Eski sunumdaki panel notu burada duruyor."])])).result
    calls.length = 0

    // A file that was removed from the selection after an earlier attempt.
    const draft = await client.createDraft("deneme", new AbortController().signal)
    await client.upload(draft, textFile("kaldirilan.txt", ["Kaldırılan dosyadaki panel bilgisi."]), () => undefined, new AbortController().signal)
    await settle()
    const run = await create("", [textFile("secili.txt")], draft)
    await run.result
    const sent = calls.map((call) => call.prompt).join(" ")
    expect(sent).toContain("secili.txt")
    expect(sent).not.toMatch(/yabanci\.txt|eski\.txt|kaldirilan\.txt|gizli/)
  })

  it("stops with the file's own message when one cannot be processed", async () => {
    const calls = groq()
    const run = await create("Özetle", [new File([new Uint8Array(pdf([""]))], "tarama.pdf")])
    await expect(run.result).rejects.toThrow(/“tarama\.pdf” işlenemedi/)
    expect(run.statuses()[0].at(-1)).toBe("failed")
    expect(calls).toHaveLength(0)
    expect(await listPresentations(OWNER)).toEqual([])
  })

  it("says the sources are not enough instead of inventing a deck", async () => {
    groq({ grounded_plan: () => ({ title: "", slides: [] }) })
    const run = await create("Fransız mutfağı tarihi sunumu", [textFile("panel.txt")])
    await expect(run.result).rejects.toThrow("yeterli bilgi bulamadım")
    expect(await listPresentations(OWNER)).toEqual([])
  })

  it("belongs to its owner only", async () => {
    groq()
    const { id } = await (await create("", [textFile("panel.txt")])).result
    state.userId = OTHER
    expect((await documentRoute.GET(get(), params({ id }))).status).toBe(404)
    expect((await knowledgeRoute.GET(get(), params({ id }))).status).toBe(404)
    const draft = await client.createDraft("x", new AbortController().signal)
    state.userId = OWNER
    groq()
    await expect(client.generate({ topic: "x", documentId: draft }, { signal: new AbortController().signal, onStage: () => undefined }))
      .rejects.toThrow("Resource not found.")
  })

  it("exports the generated presentation to PDF and PPTX", async () => {
    groq()
    const { id } = await (await create("", [textFile("panel.txt")])).result
    expect((await pdfRoute.GET(get(), params({ id }))).status).toBe(200)
    const response = await pptxRoute.GET(get(), params({ id }))
    expect(response.status).toBe(200)
    const archive = await JSZip.loadAsync(await response.arrayBuffer())
    expect(await archive.file("ppt/slides/slide2.xml")!.async("string")).toContain("elektriğe çevirir")
  })
})

describe("quality", () => {
  const run = async () => (await stored((await (await create("", [textFile("panel.txt")])).result).id)).deck

  it("repairs only the weak slide", async () => {
    const calls = groq({
      grounded_slide_text: (call) => ({
        slides: plannedIndexes(call.prompt).map((index) =>
          index === 2 && !call.prompt.includes("problemsToFix") ? { ...writtenSlide(index), bullets: ["Verim azalır"] } : writtenSlide(index)),
      }),
    })
    const deck = await run()
    const repairs = calls.filter((call) => call.prompt.includes("problemsToFix"))
    expect(repairs.map((call) => plannedIndexes(call.prompt))).toEqual([[2]])
    expect(deck.slides[2].bullets).toEqual(BULLETS[2])
  })

  it("writes a slide from its plan and sources when the model cannot, without failing the deck", async () => {
    groq({ grounded_slide_text: () => "not json" })
    const deck = await run()
    expect(deck.slides.map((slide) => slide.title)).toEqual(TITLES)
    expect(deck.slides[1].bullets).toEqual(BULLETS[1])
    expect(deck.slides[1].contentSource).toBe("plan-fallback")
  })

  it("removes filler, repeats and invented figures that survive the repair", async () => {
    groq({
      grounded_slide_text: (call) => ({
        slides: plannedIndexes(call.prompt).map((index) => ({
          ...writtenSlide(index),
          title: index === 2 ? TITLES[1] : TITLES[index],
          bullets: index === 2
            ? ["Bu slaytta verim konusu ele alınmaktadır.", "", BULLETS[1][0], "Panel verimi her yıl yüzde 45 artar"]
            : BULLETS[index],
        })),
      }),
    })
    const deck = await run()
    const titles = deck.slides.map((slide) => slide.title)
    expect(new Set(titles).size).toBe(titles.length)
    expect(deck.slides[2].bullets).toEqual(BULLETS[2])
    expect(deck.slides.flatMap((slide) => slide.bullets).join(" ")).not.toMatch(/Bu slaytta|45/)
  })

  it("accepts only figures the sources have", () => {
    const sources = [{ content: "Kapasite 1.250 MW oldu, payı %18 arttı.", heading: null }] as never
    expect(hasUnsupportedNumber("Kapasite 1250 MW oldu ve payı %18 arttı", sources)).toBe(false)
    expect(hasUnsupportedNumber("Üç yöntem ve 2 adım vardır", sources)).toBe(false)
    expect(hasUnsupportedNumber("Kapasite 1400 MW oldu", sources)).toBe(true)
    expect(hasUnsupportedNumber("Pay 5 milyon arttı", sources)).toBe(true)
  })
})

describe("routes", () => {
  it("opens the asked presentation in the editor and keeps creation on the main screen", async () => {
    const { default: EditorPage } = await import("../../app/(protected)/editor/[id]/page")
    const { default: Home } = await import("../../app/(protected)/page")
    const { default: NewPage } = await import("../../app/(protected)/new/page")
    const open = async (panel?: string) =>
      (await EditorPage({ ...params({ id: "doc-7" }), searchParams: Promise.resolve({ panel }) })).props
    expect(await open("acik")).toMatchObject({ docId: "doc-7", initialInspector: true })
    expect(await open("kapali")).toMatchObject({ docId: "doc-7", initialInspector: false })
    expect((await open()).initialInspector).toBeUndefined()

    const home = async (search: Record<string, string>) => (await Home({ searchParams: Promise.resolve(search) }))
    expect((await home({ sunum: "doc-7" })).props).toMatchObject({ deckId: "doc-7" })
    expect((await home({ topic: "Uzay" })).props).toMatchObject({ initialTopic: "Uzay" })
    await expect(home({ doc: "doc-7" })).rejects.toThrow("redirect:/editor/doc-7")
    await expect(NewPage({ searchParams: Promise.resolve({ topic: "Uzay" }) })).rejects.toThrow("redirect:/?topic=Uzay")
    expect(await allDocuments()).toHaveLength(0)
  })
})
