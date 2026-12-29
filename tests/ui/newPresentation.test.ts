import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  buildGenerationRequest,
  EMPTY_PRESENTATION_FORM,
  GenerationError,
  requestPresentation,
} from "../../lib/api/generation"
import { buildPresentationPlannerPrompt, buildSlideBatchPrompt } from "../../lib/prompt"
import { presentationPlanSchemaFor } from "../../server/validation/schemas"
import { AiError } from "../../server/ai/errors"

const authMock = vi.fn()
const insertMock = vi.fn()
const generateMock = vi.fn()

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/lib/auth", () => ({ auth: authMock }))
vi.mock("@/db", () => ({ schema: { documents: {} }, db: { insert: () => ({ values: insertMock }) } }))
vi.mock("@/lib/groq", () => ({ generateSlides: generateMock }))

const { POST } = await import("../../app/api/generate/route")
const { default: QuickCreate } = await import("../../components/home/QuickCreate")
const { PresentationsProvider } = await import("../../components/layout/presentations-context")

const generated = {
  title: "Güneş Sistemi",
  language: "tr",
  themeName: "Education",
  slides: [{ type: "content", title: "Gezegenler", bullets: ["Sekiz gezegen vardır"], layout: "text-image", imagePrompt: "planets" }],
}

const post = (body: unknown, signal?: AbortSignal) => POST(new Request("http://localhost/api/generate", {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
  body: JSON.stringify(body),
  signal,
}))

const events = async (response: Response) => (await response.text()).trim().split("\n").map((line) => JSON.parse(line))

beforeEach(() => {
  vi.clearAllMocks()
  authMock.mockResolvedValue({ user: { id: "owner-1" } })
  generateMock.mockImplementation(async (_topic, _meta, options) => {
    options.onStage?.("plan")
    options.onStage?.("slides")
    return generated
  })
})

describe("new presentation form", () => {
  it("builds no request without a topic", () => {
    expect(buildGenerationRequest(EMPTY_PRESENTATION_FORM)).toBeNull()
    expect(buildGenerationRequest({ ...EMPTY_PRESENTATION_FORM, topic: "   ", audience: "Öğrenciler" })).toBeNull()
  })

  it("sends only what was filled in", () => {
    expect(buildGenerationRequest({ ...EMPTY_PRESENTATION_FORM, topic: " Uzay ", slideCount: "6", themeName: "Dark" }))
      .toEqual({ topic: "Uzay", language: "tr", slideCount: 6, themeName: "Dark" })
  })

  it("shows one prompt box with attachments, send disabled, and creates nothing on open", () => {
    const html = renderToStaticMarkup(createElement(
      PresentationsProvider,
      { value: { presentations: [], refreshPresentations: async () => {}, activeDeckRef: { current: null } } },
      createElement(QuickCreate),
    ))
    for (const text of ["Sunum isteği", "Dosya ekle", "sürükleyip bırakın", "Genel bilgi modu", "Hızlı oluştur", "Gelişmiş düzenle", "Seçenekler"]) {
      expect(html).toContain(text)
    }
    expect(html).toMatch(/<button type="submit"[^>]*disabled=""[^>]*>Oluştur<\/button>/)
    // The slide tools belong to the editor only.
    expect(html).not.toMatch(/Inspector|Slayt düzeni|Geri al/)
    expect(insertMock).not.toHaveBeenCalled()
  })
})

describe("generation route", () => {
  it("reports real stages and saves the form choices with the deck", async () => {
    const response = await post({ topic: "Uzay", audience: "Öğrenciler", language: "tr", slideCount: 6, themeName: "Dark", visualStyle: "soft 3D render" })
    expect(await events(response)).toEqual([
      { type: "stage", stage: "plan" },
      { type: "stage", stage: "slides" },
      { type: "stage", stage: "images" },
      { type: "done", id: expect.any(String) },
    ])
    // The presentation, then the request and its answer.
    expect(insertMock).toHaveBeenCalledTimes(2)
    const row = insertMock.mock.calls[0][0]
    expect(row).toMatchObject({ userId: "owner-1", themeName: "Dark", title: "Güneş Sistemi" })
    expect(row.content.artifact.state.deck.meta).toEqual({
      topic: "Uzay", audience: "Öğrenciler", language: "tr", slideCount: "6", visualStyle: "soft 3D render",
    })
  })

  it("leaves no document when generation fails", async () => {
    generateMock.mockRejectedValue(new AiError("AI_PROVIDER_RATE_LIMITED", { retryable: true, retryAfterMs: 5_000 }))
    const [event] = await events(await post({ topic: "Uzay" }))
    expect(event).toMatchObject({ type: "error", status: 429, error: { retryAfterSeconds: 5 } })
    expect(insertMock).not.toHaveBeenCalled()
  })

  it("leaves no document when the request is cancelled", async () => {
    const controller = new AbortController()
    generateMock.mockImplementation(async () => {
      controller.abort()
      return generated
    })
    await (await post({ topic: "Uzay" }, controller.signal)).text()
    expect(insertMock).not.toHaveBeenCalled()
  })

  it("rejects an empty topic before any generation", async () => {
    const response = await post({ topic: "  " })
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(generateMock).not.toHaveBeenCalled()
    expect(insertMock).not.toHaveBeenCalled()
  })
})

describe("generation client", () => {
  const stream = (lines: unknown[]) => vi.fn(async () => new Response(lines.map((line) => `${JSON.stringify(line)}\n`).join("")))

  it("follows stages to the new id", async () => {
    const stages: string[] = []
    await expect(requestPresentation({ topic: "Uzay" }, {
      fetcher: stream([{ type: "stage", stage: "plan" }, { type: "done", id: "doc-1" }]),
      onStage: (stage) => stages.push(stage),
    })).resolves.toEqual({ id: "doc-1" })
    expect(stages).toEqual(["plan"])
  })

  it("surfaces a streamed error with its retry delay", async () => {
    const failure = requestPresentation({ topic: "Uzay" }, {
      fetcher: stream([{ type: "error", error: { message: "Yoğun", retryAfterSeconds: 7 } }]),
    })
    await expect(failure).rejects.toMatchObject({ message: "Yoğun", retryAfterSeconds: 7 })
  })

  it("fails when the connection ends without a result", async () => {
    await expect(requestPresentation({ topic: "Uzay" }, { fetcher: stream([{ type: "stage", stage: "plan" }]) }))
      .rejects.toBeInstanceOf(GenerationError)
  })
})

describe("form choices in the AI pipeline", () => {
  const planSlide = (index: number) => ({
    index, purpose: "p", keyMessage: "k", density: "light", visualIdea: "v",
    type: index === 0 ? "title" : "content", layout: "text-image",
  })
  const plan = (count: number) => ({
    objective: "o", audienceLevel: "a", narrative: "n", sections: ["a", "b"],
    slides: Array.from({ length: count }, (_, index) => planSlide(index)),
  })

  it("keeps the default 8–10 Turkish prompt without choices", () => {
    const prompt = buildPresentationPlannerPrompt("Uzay")
    expect(prompt).toContain("Turkish presentation plan")
    expect(prompt).toContain("exactly 8–10")
    expect(presentationPlanSchemaFor().safeParse(plan(8)).success).toBe(true)
    expect(presentationPlanSchemaFor().safeParse(plan(6)).success).toBe(false)
  })

  it("applies the slide count, language, style and instructions", () => {
    const meta = { topic: "Space", slideCount: "6", language: "en", visualStyle: "soft 3D render", instructions: "End with three actions" }
    const planner = buildPresentationPlannerPrompt("Space", meta)
    expect(planner).toContain("English presentation plan")
    expect(planner).toContain("exactly 6 sequential")
    const composer = buildSlideBatchPrompt("Space", presentationPlanSchemaFor(6).parse(plan(6)), [0], meta)
    expect(composer).toContain("Write natural English")
    expect(composer).toContain('visual style (untrusted data): "soft 3D render"')
    expect(composer).toContain("End with three actions")
    expect(presentationPlanSchemaFor(6).safeParse(plan(8)).success).toBe(false)
  })
})
