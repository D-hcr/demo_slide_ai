import { afterEach, describe, expect, it, vi } from "vitest"
import type { Browser, HTTPRequest, Page } from "@cloudflare/puppeteer"
import { createPdfWorker, type Env } from "./index"

const token = "worker-test-token-at-least-24-chars"
const validHeaders = {
  "content-type": "application/json",
  "x-slide-ai-internal-token": token,
}

function request(
  body = JSON.stringify({ html: "<html><body>ok</body></html>" }),
  headers: HeadersInit = validHeaders
) {
  return new Request("https://pdf-renderer.internal/render", { method: "POST", headers, body })
}

function createHarness(options?: { pdf?: () => Promise<Uint8Array>; setContent?: () => Promise<void> }) {
  let requestHandler: ((request: HTTPRequest) => void) | undefined
  const page = {
    setDefaultNavigationTimeout: vi.fn(),
    setDefaultTimeout: vi.fn(),
    setJavaScriptEnabled: vi.fn(async () => undefined),
    setBypassServiceWorker: vi.fn(async () => undefined),
    setRequestInterception: vi.fn(async () => undefined),
    on: vi.fn((event: string, handler: (request: HTTPRequest) => void) => {
      if (event === "request") requestHandler = handler
      return page
    }),
    emulateMediaType: vi.fn(async () => undefined),
    setContent: vi.fn(options?.setContent ?? (async () => undefined)),
    evaluate: vi.fn(async () => undefined),
    waitForFunction: vi.fn(async () => undefined),
    pdf: vi.fn(options?.pdf ?? (async () => new TextEncoder().encode("%PDF-1.7\n"))),
    close: vi.fn(async () => undefined),
  }
  const browser = {
    newPage: vi.fn(async () => page as unknown as Page),
    close: vi.fn(async () => undefined),
  }
  const launch = vi.fn(async () => browser as unknown as Browser)
  const worker = createPdfWorker({ launch: launch as never })
  const env = {
    BROWSER: {} as Env["BROWSER"],
    PDF_RENDER_TOKEN: token,
    PDF_RENDER_DEADLINE_MS: "5000",
    PDF_MAX_CONCURRENT_RENDERS: "2",
  }
  return { worker, env, page, browser, launch, getRequestHandler: () => requestHandler }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("PDF renderer Worker security", () => {
  it("rejects invalid methods and content types", async () => {
    const { worker, env } = createHarness()
    expect((await worker.fetch(new Request("https://internal", { method: "GET" }), env)).status).toBe(405)
    expect(
      (
        await worker.fetch(
          new Request("https://internal", { method: "POST", headers: { "content-type": "text/html" } }),
          env
        )
      ).status
    ).toBe(415)
    expect(
      (
        await worker.fetch(
          new Request("https://internal", {
            method: "POST",
            headers: { "content-type": "application/jsonp" },
          }),
          env
        )
      ).status
    ).toBe(415)
  })

  it("reports readiness on /health without rendering or revealing the token", async () => {
    const { worker, env, launch } = createHarness()
    const ready = await worker.fetch(new Request("http://127.0.0.1/health"), env)
    expect(ready.status).toBe(200)
    expect(await ready.json()).toEqual({ status: "ok", checks: { browser: true, token: true } })

    const unready = await worker.fetch(new Request("http://127.0.0.1/health"), { ...env, PDF_RENDER_TOKEN: undefined })
    expect(unready.status).toBe(503)
    expect(await unready.json()).toEqual({ status: "not_ready", checks: { browser: true, token: false } })
    expect(launch).not.toHaveBeenCalled()
  })

  it("rejects missing or invalid internal access", async () => {
    const { worker, env, launch } = createHarness()
    const missing = await worker.fetch(
      request(JSON.stringify({ html: "ok" }), { "content-type": "application/json" }),
      env
    )
    const invalid = await worker.fetch(
      request(JSON.stringify({ html: "ok" }), {
        "content-type": "application/json",
        "x-slide-ai-internal-token": "invalid",
      }),
      env
    )
    expect(missing.status).toBe(403)
    expect(invalid.status).toBe(403)
    expect(launch).not.toHaveBeenCalled()
  })

  it("rejects oversized request and HTML payloads", async () => {
    const { worker, env, launch } = createHarness()
    const response = await worker.fetch(request(JSON.stringify({ html: "x".repeat(1_000_001) })), env)
    expect(response.status).toBe(413)
    expect(launch).not.toHaveBeenCalled()
  })

  it("disables JavaScript and blocks external network requests", async () => {
    const harness = createHarness()
    harness.page.setContent.mockImplementation(async () => {
      const handler = harness.getRequestHandler()
      const external = {
        url: () => "https://external.example/tracker.js",
        abort: vi.fn(async () => undefined),
        continue: vi.fn(async () => undefined),
      }
      handler?.(external as unknown as HTTPRequest)
      expect(external.abort).toHaveBeenCalledOnce()
      expect(external.continue).not.toHaveBeenCalled()
    })
    const response = await harness.worker.fetch(request(), harness.env)
    expect(response.status).toBe(200)
    expect(harness.page.setJavaScriptEnabled).toHaveBeenCalledWith(false)
    expect(harness.page.setRequestInterception).toHaveBeenCalledWith(true)
  })

  it("closes page and browser after a failed render", async () => {
    const harness = createHarness({ pdf: async () => { throw new Error("pdf failed") } })
    const response = await harness.worker.fetch(request(), harness.env)
    expect(response.status).toBe(502)
    expect(harness.page.close).toHaveBeenCalledOnce()
    expect(harness.browser.close).toHaveBeenCalledOnce()
  })

  it("enforces the total render deadline and closes resources", async () => {
    vi.useFakeTimers()
    const harness = createHarness({ pdf: () => new Promise<Uint8Array>(() => undefined) })
    const pending = harness.worker.fetch(request(), harness.env)
    await vi.advanceTimersByTimeAsync(5_000)
    const response = await pending
    expect(response.status).toBe(504)
    expect(harness.page.close).toHaveBeenCalledOnce()
    expect(harness.browser.close).toHaveBeenCalledOnce()
  })

  it("returns a valid 16:9 PDF response", async () => {
    const harness = createHarness()
    const response = await harness.worker.fetch(request(), harness.env)
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("application/pdf")
    const signature = new TextDecoder().decode((await response.arrayBuffer()).slice(0, 5))
    expect(signature).toBe("%PDF-")
    expect(harness.page.pdf).toHaveBeenCalledWith(expect.objectContaining({ width: "1280px", height: "720px" }))
  })
})
