import puppeteer, {
  type Browser,
  type BrowserWorker,
  type HTTPRequest,
  type Page,
} from "@cloudflare/puppeteer"

const MAX_REQUEST_BYTES = 1_200_000
const MAX_HTML_BYTES = 1_000_000
const DEFAULT_RENDER_DEADLINE_MS = 60_000
const DEFAULT_MAX_CONCURRENT_RENDERS = 2

export interface Env {
  BROWSER: BrowserWorker
  PDF_RENDER_TOKEN?: string
  PDF_RENDER_DEADLINE_MS?: string
  PDF_MAX_CONCURRENT_RENDERS?: string
}

type WorkerDependencies = {
  launch: typeof puppeteer.launch
}

let activeRenders = 0

function jsonError(error: string, status: number) {
  return Response.json(
    { error },
    { status, headers: { "cache-control": "no-store" } }
  )
}

function constantTimeEqual(left: string, right: string) {
  const maxLength = Math.max(left.length, right.length)
  let difference = left.length ^ right.length
  for (let index = 0; index < maxLength; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0)
  }
  return difference === 0
}

function parseBoundedInteger(value: string | undefined, fallback: number, min: number, max: number) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback
}

async function readLimitedRequestBody(request: Request) {
  const declaredLength = Number(request.headers.get("content-length") ?? "0")
  if (declaredLength > MAX_REQUEST_BYTES) throw new Error("REQUEST_TOO_LARGE")
  if (!request.body) throw new Error("EMPTY_BODY")

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel("request-size-limit")
        throw new Error("REQUEST_TOO_LARGE")
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes)
}

async function parseHtmlPayload(request: Request) {
  const raw = await readLimitedRequestBody(request)
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    throw new Error("INVALID_JSON")
  }
  const html =
    typeof body === "object" && body !== null && "html" in body
      ? (body as { html?: unknown }).html
      : undefined
  if (typeof html !== "string" || !html.trim()) throw new Error("INVALID_HTML")
  if (new TextEncoder().encode(html).byteLength > MAX_HTML_BYTES) {
    throw new Error("HTML_TOO_LARGE")
  }
  return html
}

async function waitForFonts(page: Page) {
  await page.evaluate(async () => {
    const browserGlobal = globalThis as unknown as {
      document?: { fonts?: { ready?: Promise<unknown> } }
    }
    if (browserGlobal.document?.fonts?.ready) await browserGlobal.document.fonts.ready
  })
}

async function waitForImages(page: Page, timeoutMs: number) {
  await page.waitForFunction(
    () => {
      const browserGlobal = globalThis as unknown as {
        document?: {
          images?: ArrayLike<{
            getAttribute(name: string): string | null
            complete: boolean
            naturalWidth: number
          }>
        }
      }
      const images = Array.from(browserGlobal.document?.images ?? [])
      return images
        .filter((image) => Boolean(image.getAttribute("src")))
        .every((image) => image.complete && image.naturalWidth > 0)
    },
    { timeout: timeoutMs }
  )
}

function networkRequestHandler(request: HTTPRequest) {
  const url = request.url()
  if (url.startsWith("data:") || url.startsWith("about:") || url.startsWith("blob:")) {
    void request.continue()
    return
  }
  void request.abort("blockedbyclient")
}

async function closeResources(page: Page | null, browser: Browser | null) {
  if (page) {
    try {
      await page.close()
    } catch {
      // Resource cleanup is best-effort and never changes the safe response.
    }
  }
  if (browser) {
    try {
      await browser.close()
    } catch {
      // Resource cleanup is best-effort and never changes the safe response.
    }
  }
}

async function renderPdf(html: string, env: Env, dependencies: WorkerDependencies) {
  const deadlineMs = parseBoundedInteger(
    env.PDF_RENDER_DEADLINE_MS,
    DEFAULT_RENDER_DEADLINE_MS,
    5_000,
    120_000
  )
  let browser: Browser | null = null
  let page: Page | null = null
  let timeoutId: ReturnType<typeof setTimeout> | undefined

  try {
    const work = (async () => {
      browser = await dependencies.launch(env.BROWSER)
      page = await browser.newPage()
      page.setDefaultNavigationTimeout(Math.min(deadlineMs, 45_000))
      page.setDefaultTimeout(Math.min(deadlineMs, 45_000))
      await page.setJavaScriptEnabled(false)
      await page.setBypassServiceWorker(true)
      await page.setRequestInterception(true)
      page.on("request", networkRequestHandler)
      await page.emulateMediaType("print")
      await page.setContent(html, { waitUntil: "domcontentloaded", timeout: Math.min(deadlineMs, 45_000) })
      await waitForFonts(page)
      await waitForImages(page, Math.min(10_000, deadlineMs))
      return page.pdf({
        width: "1280px",
        height: "720px",
        printBackground: true,
        preferCSSPageSize: true,
        margin: { top: "0px", right: "0px", bottom: "0px", left: "0px" },
      })
    })()

    const deadline = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error("RENDER_TIMEOUT")), deadlineMs)
    })
    return await Promise.race([work, deadline])
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
    await closeResources(page, browser)
  }
}

export function createPdfWorker(dependencies: WorkerDependencies = { launch: puppeteer.launch }) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      // Readiness only: says whether rendering can work, never any configured value.
      if (request.method === "GET" && new URL(request.url).pathname === "/health") {
        const checks = {
          browser: Boolean(env.BROWSER),
          token: (env.PDF_RENDER_TOKEN?.length ?? 0) >= 24,
        }
        const ready = checks.browser && checks.token
        return Response.json(
          { status: ready ? "ok" : "not_ready", checks },
          { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } }
        )
      }
      if (request.method !== "POST") return jsonError("METHOD_NOT_ALLOWED", 405)
      const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase()
      if (contentType !== "application/json") return jsonError("INVALID_CONTENT_TYPE", 415)

      const expectedToken = env.PDF_RENDER_TOKEN
      const suppliedToken = request.headers.get("x-slide-ai-internal-token") ?? ""
      if (!expectedToken || expectedToken.length < 24 || !constantTimeEqual(suppliedToken, expectedToken)) {
        return jsonError("INTERNAL_ACCESS_REQUIRED", 403)
      }

      const maxConcurrent = parseBoundedInteger(
        env.PDF_MAX_CONCURRENT_RENDERS,
        DEFAULT_MAX_CONCURRENT_RENDERS,
        1,
        8
      )
      // This is an isolate-local safety valve. Global limits must still be set
      // through Cloudflare Browser Rendering/account controls.
      if (activeRenders >= maxConcurrent) return jsonError("RENDER_CAPACITY_EXCEEDED", 429)

      let html: string
      try {
        html = await parseHtmlPayload(request)
      } catch (error) {
        const code = error instanceof Error ? error.message : "INVALID_REQUEST"
        const status = code.includes("TOO_LARGE") ? 413 : 400
        return jsonError(/^[A-Z0-9_]+$/.test(code) ? code : "INVALID_REQUEST", status)
      }

      activeRenders += 1
      try {
        const pdf = await renderPdf(html, env, dependencies)
        const pdfBody = new Uint8Array(pdf).buffer
        return new Response(pdfBody, {
          headers: {
            "content-type": "application/pdf",
            "cache-control": "no-store",
            "content-length": String(pdf.byteLength),
          },
        })
      } catch (error) {
        const code = error instanceof Error && error.message === "RENDER_TIMEOUT"
          ? "RENDER_TIMEOUT"
          : "RENDER_FAILED"
        return jsonError(code, code === "RENDER_TIMEOUT" ? 504 : 502)
      } finally {
        activeRenders -= 1
      }
    },
  }
}

export default createPdfWorker()
