import { readFile } from "node:fs/promises"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { chatInputHeight } from "../../lib/ui/chatInput"
import { canonicalizeSlide, findTitleElement } from "../../lib/presentation/canonical"
import { applyInlineText, removeSlideImage } from "../../lib/presentation/slideEdits"
import { getThemeByName } from "../../lib/slideThemes"
import { fetchPdfWorkerStatus, type PdfWorkerStatus } from "../../components/export/usePdfWorkerStatus"

const authMock = vi.fn()
const targetMock = vi.fn()
vi.mock("@/lib/auth", () => ({ auth: authMock }))
vi.mock("@/lib/export/pdfRuntime", () => ({ resolvePdfRendererTarget: targetMock }))

const { GET: health } = await import("../../app/api/export/pdf/health/route")
const { default: SlideToolbar } = await import("../../components/slides/SlideToolbar")
const { default: ChatInput } = await import("../../components/chat/ChatInput")
const { default: SlideCanvas } = await import("../../components/slides/SlideCanvas")

beforeEach(() => {
  vi.clearAllMocks()
  authMock.mockResolvedValue({ user: { id: "owner-1" } })
  targetMock.mockResolvedValue({ kind: "local", url: "http://127.0.0.1:8788/render", token: "t".repeat(24) })
})

const slide = (layout: "text-image" | "title-cover" = "text-image") => canonicalizeSlide({
  id: "slide-1", title: "Başlık", subtitle: "Alt başlık", layout,
  bullets: ["Bir", "İki"], imagePrompt: "A planet", imageUrl: "https://image.pollinations.ai/prompt/x",
})

describe("chat prompt input", () => {
  it("starts at 72px, grows with the text and then scrolls", () => {
    expect(chatInputHeight(20)).toBe(72)
    expect(chatInputHeight(130)).toBe(130)
    expect(chatInputHeight(900)).toBe(220)
    const html = renderToStaticMarkup(createElement(ChatInput, { onSend: async () => {} }))
    expect(html).toContain("min-height:72px")
    expect(html).toContain("overflow-y-auto")
    expect(html).toContain("Shift+Enter")
  })

  it("is disabled while loading and counts down before a retry", () => {
    const html = renderToStaticMarkup(createElement(ChatInput, { onSend: async () => {}, disabled: true, rateLimitRemaining: 12 }))
    expect(html).toMatch(/<textarea[^>]*disabled=""/)
    expect(html).toContain("12 saniye")
  })

  it("collapses on its own below 1280px and can be toggled", async () => {
    const source = await readFile("components/chat/ChatWorkspace.tsx", "utf8")
    expect(source).toContain("(max-width: 1279px)")
    expect(source).toContain("w-80")
    expect(source).toContain("Sohbet panelini daralt")
  })
})

describe("editing on the slide", () => {
  it("changes the title and only its element", () => {
    const before = slide()
    const title = findTitleElement(before)!
    const after = applyInlineText(before, title.id, "Yeni başlık")
    expect(after.title).toBe("Yeni başlık")
    expect(after.elements?.filter((element) => element.id !== title.id)).toEqual(before.elements?.filter((element) => element.id !== title.id))
    expect(applyInlineText(before, title.id, "   ")).toBe(before)
  })

  it("edits bullets one per line", () => {
    const before = slide()
    const list = before.elements!.find((element) => element.type === "list")!
    const after = applyInlineText(before, list.id, "• Üç\n\nDört\n")
    expect(after.bullets).toEqual(["Üç", "Dört"])
    expect(after.elements?.find((element) => element.id === list.id)?.items).toEqual(["Üç", "Dört"])
  })

  it("edits the subtitle of a cover", () => {
    const before = slide("title-cover")
    const subtitle = before.elements!.find((element) => element.text === "Alt başlık")!
    expect(applyInlineText(before, subtitle.id, "Yeni alt").subtitle).toBe("Yeni alt")
  })

  it("offers double-click editing and an on-slide refresh button without the inspector", () => {
    const html = renderToStaticMarkup(createElement(SlideCanvas, {
      slide: slide(), theme: getThemeByName("Modern"), interactive: true,
      enableImageGeneration: true, onTextCommit: () => {},
    }))
    expect(html).toContain("Düzenlemek için çift tıklayın")
    expect(html).toContain("Görseli yenile")
  })

  it("has no edit or refresh controls in thumbnails", () => {
    const html = renderToStaticMarkup(createElement(SlideCanvas, { slide: slide(), theme: getThemeByName("Modern") }))
    expect(html).not.toContain("çift tıklayın")
    expect(html).not.toContain("Görseli yenile")
  })

  it("reports when a slide has no picture to remove", () => {
    expect(removeSlideImage(canonicalizeSlide({ id: "s", title: "T", bullets: ["a"], imagePrompt: "", layout: "agenda" }))).toBeNull()
  })

  it("keeps the inspector closed by preference and limits image fields to advanced ones", async () => {
    expect(await readFile("components/slides/SlideWorkspace.tsx", "utf8")).toContain("useInspectorPreference()")
    const inspector = await readFile("components/slides/ActiveSlideEditor.tsx", "utf8")
    for (const label of ["Alt metin", "Fit", "Zoom", "Odak X", "Image prompt"]) expect(inspector).toContain(label)
    expect(inspector).not.toContain("Görsel URL")
  })
})

describe("PDF worker status", () => {
  const toolbar = (pdfStatus: PdfWorkerStatus) => renderToStaticMarkup(createElement(SlideToolbar, {
    onAdd() {}, onDuplicate() {}, onDelete() {}, onMoveUp() {}, onMoveDown() {}, onSave() {},
    onRegenerateText() {}, onRegenerateImage() {}, onExportPdf() {}, onExportPptx() {},
    isExportingPdf: false, isExportingPptx: false, onUndo() {}, onRedo() {}, canUndo: false, canRedo: false,
    isUndoing: false, isRedoing: false, isSaving: false, isDirty: false, deckId: "d", pdfStatus,
    onRecheckPdf() {}, onToggleInspector() {}, inspectorOpen: false, zoom: 1, onZoomChange() {},
    showGrid: false, onToggleGrid() {}, snapToGrid: true, onToggleSnap() {},
  }))
  const button = (html: string, label: string) => html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0] ?? ""

  it("disables only PDF, with an explanation, when the worker is down", () => {
    const html = toolbar("unavailable")
    expect(html).toContain("PDF worker çalışmıyor")
    expect(html).toContain("workers/pdf-renderer run dev")
    expect(button(html, "PDF indir")).toContain('disabled=""')
    expect(button(html, "PPTX indir")).not.toContain('disabled=""')
  })

  it.each([["ready", "PDF worker hazır"], ["checking", "PDF worker kontrol ediliyor"]] as const)("shows %s", (status, label) => {
    const html = toolbar(status)
    expect(html).toContain(label)
    expect(button(html, "PDF indir")).not.toContain('disabled=""')
  })

  it("probes the worker's /health and reports only readiness", async () => {
    const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ status: "ok" }))
    const response = await health()
    expect(await response.json()).toEqual({ status: "ready" })
    expect(String(fetcher.mock.calls[0][0])).toBe("http://127.0.0.1:8788/health")
    fetcher.mockRejectedValue(new TypeError("fetch failed"))
    expect(await (await health()).json()).toEqual({ status: "unavailable" })
    targetMock.mockRejectedValue(new Error("PDF_RENDERER_NOT_CONFIGURED"))
    expect(await (await health()).json()).toEqual({ status: "unavailable" })
  })

  it("requires sign-in and treats a failed check as unavailable", async () => {
    authMock.mockResolvedValue(null)
    expect((await health()).status).toBe(401)
    expect(await fetchPdfWorkerStatus(async () => new Response(null, { status: 401 }))).toBe("unavailable")
    expect(await fetchPdfWorkerStatus(async () => Response.json({ status: "ready" }))).toBe("ready")
  })
})
