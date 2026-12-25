const DEFAULT_RENDER_TIMEOUT_MS = 70_000
const MAX_PDF_BYTES = 30 * 1024 * 1024

export type PdfRendererBinding = {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>
}

export type PdfRendererTarget =
  | { kind: "service-binding"; binding: PdfRendererBinding; token: string }
  | { kind: "local"; url: string; token: string }

export class PdfRenderError extends Error {
  constructor(
    public readonly code: string,
    public readonly status = 502
  ) {
    super(code)
    this.name = "PdfRenderError"
  }
}

async function readLimitedPdf(response: Response) {
  const declaredLength = Number(response.headers.get("content-length") ?? "0")
  if (declaredLength > MAX_PDF_BYTES) throw new PdfRenderError("PDF_RESPONSE_TOO_LARGE")
  if (!response.body) throw new PdfRenderError("PDF_RESPONSE_EMPTY")

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_PDF_BYTES) {
        await reader.cancel("pdf-size-limit")
        throw new PdfRenderError("PDF_RESPONSE_TOO_LARGE")
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), total)
}

export async function renderPdfViaWorker(args: {
  target: PdfRendererTarget
  html: string
  timeoutMs?: number
}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), args.timeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS)
  const headers = {
    "content-type": "application/json",
    "x-slide-ai-internal-token": args.target.token,
  }

  try {
    const init: RequestInit = {
      method: "POST",
      headers,
      body: JSON.stringify({ html: args.html }),
      signal: controller.signal,
    }
    const response =
      args.target.kind === "service-binding"
        ? await args.target.binding.fetch("https://pdf-renderer.internal/render", init)
        : await fetch(args.target.url, init)

    if (!response.ok) {
      let code = "PDF_RENDERER_REJECTED"
      try {
        const body = (await response.json()) as { error?: unknown }
        if (typeof body.error === "string" && /^[A-Z0-9_]{3,80}$/.test(body.error)) code = body.error
      } catch {
        // The downstream response body is intentionally not exposed.
      }
      throw new PdfRenderError(code, response.status >= 500 ? 502 : response.status)
    }

    const contentType = response.headers.get("content-type") ?? ""
    if (!contentType.toLowerCase().startsWith("application/pdf")) {
      throw new PdfRenderError("PDF_RENDERER_INVALID_CONTENT_TYPE")
    }
    const pdf = await readLimitedPdf(response)
    if (pdf.length < 5 || pdf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new PdfRenderError("PDF_RENDERER_INVALID_DOCUMENT")
    }
    return pdf
  } catch (error) {
    if (controller.signal.aborted) throw new PdfRenderError("PDF_RENDERER_TIMEOUT", 504)
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/** Readiness probe. It renders nothing and reports only whether rendering can work. */
export async function checkPdfRenderer(target: PdfRendererTarget, timeoutMs = 3_000) {
  const init: RequestInit = { method: "GET", cache: "no-store", signal: AbortSignal.timeout(timeoutMs) }
  try {
    const response = target.kind === "service-binding"
      ? await target.binding.fetch("https://pdf-renderer.internal/health", init)
      : await fetch(new URL("/health", target.url), init)
    return response.ok
  } catch {
    return false
  }
}
