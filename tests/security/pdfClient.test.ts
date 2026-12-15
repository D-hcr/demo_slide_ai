import { describe, expect, it, vi } from "vitest"
import { renderPdfViaWorker, type PdfRendererBinding } from "../../lib/export/pdfClient"
import { resolvePdfRendererTargetFrom } from "../../lib/export/pdfRuntime"

const token = "a-secure-test-token-with-24-chars"
const pdf = new TextEncoder().encode("%PDF-1.7\n")

describe("PDF service binding client", () => {
  it("fails closed when the production binding is missing", () => {
    expect(() => resolvePdfRendererTargetFrom({ nodeEnv: "production", token })).toThrow(
      "PDF_RENDERER_SERVICE_BINDING_MISSING"
    )
  })

  it("permits local fallback only on a loopback HTTP URL", () => {
    expect(
      resolvePdfRendererTargetFrom({
        nodeEnv: "development",
        localUrl: "http://127.0.0.1:8788/render",
        token,
      })
    ).toMatchObject({ kind: "local" })
    expect(() =>
      resolvePdfRendererTargetFrom({
        nodeEnv: "development",
        localUrl: "https://public.example/render",
        token,
      })
    ).toThrow("PDF_RENDERER_LOCAL_URL_INVALID")
  })

  it("sends authenticated renders through the service binding", async () => {
    const fetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("x-slide-ai-internal-token")).toBe(token)
      return new Response(pdf, { headers: { "content-type": "application/pdf" } })
    })
    const binding: PdfRendererBinding = { fetch }
    const result = await renderPdfViaWorker({
      target: { kind: "service-binding", binding, token },
      html: "<html></html>",
    })
    expect(Buffer.from(result).subarray(0, 5).toString("ascii")).toBe("%PDF-")
    expect(fetch).toHaveBeenCalledOnce()
  })

  it("rejects non-PDF responses", async () => {
    const binding: PdfRendererBinding = {
      fetch: async () => new Response("not pdf", { headers: { "content-type": "text/plain" } }),
    }
    await expect(
      renderPdfViaWorker({ target: { kind: "service-binding", binding, token }, html: "<html></html>" })
    ).rejects.toMatchObject({ code: "PDF_RENDERER_INVALID_CONTENT_TYPE" })
  })

  it("aborts a stalled render on timeout", async () => {
    const binding: PdfRendererBinding = {
      fetch: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))
        }),
    }
    await expect(
      renderPdfViaWorker({
        target: { kind: "service-binding", binding, token },
        html: "<html></html>",
        timeoutMs: 5,
      })
    ).rejects.toMatchObject({ code: "PDF_RENDERER_TIMEOUT", status: 504 })
  })
})
