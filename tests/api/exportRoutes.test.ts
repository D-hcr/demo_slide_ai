import { beforeEach, describe, expect, it, vi } from "vitest"

const authMock = vi.fn()
const selectMock = vi.fn()
const renderMock = vi.fn()
const updateMock = vi.fn()

vi.mock("@/lib/auth", () => ({ auth: authMock }))
vi.mock("drizzle-orm", () => ({ and: vi.fn(), eq: vi.fn() }))
vi.mock("@/db", () => ({
  schema: { documents: { id: "id", userId: "userId", title: "title", themeName: "themeName", content: "content", version: "version" } },
  db: { select: selectMock, update: updateMock },
}))
vi.mock("@/lib/export/pdfRuntime", () => ({
  resolvePdfRendererTarget: vi.fn(async () => ({ kind: "local", url: "http://127.0.0.1:1/render", token: "t".repeat(24) })),
}))
vi.mock("@/lib/export/pdfClient", async (original) => ({
  ...await original<typeof import("../../lib/export/pdfClient")>(),
  renderPdfViaWorker: renderMock,
}))

const { GET: getPdf } = await import("../../app/api/documents/[id]/export/pdf/route")
const { GET: getPptx } = await import("../../app/api/documents/[id]/export/pptx/route")
const { PdfRenderError } = await import("../../lib/export/pdfClient")

const id = "123e4567-e89b-42d3-a456-426614174000"
const context = { params: Promise.resolve({ id }) }
const request = (query = "") => new Request(`http://localhost/api/documents/${id}/export${query}`)

beforeEach(() => {
  vi.clearAllMocks()
  authMock.mockResolvedValue({ user: { id: "owner-1" } })
  selectMock.mockReturnValue({ from: () => ({ where: () => ({ limit: async () => [{
    id, title: "Sunum", themeName: "Editorial", version: 4, userId: "owner-1",
    content: [{ id: "slide-1", title: "Başlık", bullets: ["Madde"], imagePrompt: "" }],
  }] }) }) })
  renderMock.mockResolvedValue(Buffer.from("%PDF-1.7 test"))
})

describe("export routes", () => {
  it("returns PDF and PPTX attachments without writing the document", async () => {
    const pdf = await getPdf(request("?version=4"), context)
    expect(pdf.status).toBe(200)
    expect(pdf.headers.get("content-type")).toBe("application/pdf")
    expect(pdf.headers.get("content-disposition")).toContain("attachment")
    const pptx = await getPptx(request("?version=4"), context)
    expect(pptx.status).toBe(200)
    expect(pptx.headers.get("content-type")).toContain("presentationml.presentation")
    expect(Buffer.from(await pptx.arrayBuffer()).subarray(0, 2).toString()).toBe("PK")
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("reports an unreachable worker as PDF_WORKER_UNAVAILABLE with the start command", async () => {
    renderMock.mockRejectedValue(new TypeError("fetch failed"))
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const response = await getPdf(request(), context)
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "PDF_WORKER_UNAVAILABLE", message: expect.stringContaining("npm --prefix workers/pdf-renderer run dev") },
    })
    expect(warn.mock.calls[0][0]).toContain("npm --prefix workers/pdf-renderer run dev")
    warn.mockRestore()
  })

  it("still exports PPTX while the PDF worker is down", async () => {
    renderMock.mockRejectedValue(new TypeError("fetch failed"))
    const response = await getPptx(request("?version=4"), context)
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer()).subarray(0, 2).toString()).toBe("PK")
    expect(renderMock).not.toHaveBeenCalled()
  })

  it("distinguishes a running worker that could not render", async () => {
    renderMock.mockRejectedValue(new PdfRenderError("HTML_TOO_LARGE", 413))
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const response = await getPdf(request(), context)
    expect(response.status).toBe(502)
    await expect(response.json()).resolves.toMatchObject({ error: { code: "PDF_RENDER_FAILED" } })
    warn.mockRestore()
  })

  it.each([["pdf", getPdf], ["pptx", getPptx]])("refuses to export a stale revision as %s", async (_name, handler) => {
    const response = await handler(request("?version=3"), context)
    expect(response.status).toBe(409)
    expect(renderMock).not.toHaveBeenCalled()
  })
})
