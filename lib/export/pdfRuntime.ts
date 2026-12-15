import { getCloudflareContext } from "@opennextjs/cloudflare"
import type { PdfRendererBinding, PdfRendererTarget } from "@/lib/export/pdfClient"

function requireToken(value: string | undefined) {
  if (!value || value.length < 24) throw new Error("PDF_RENDERER_NOT_CONFIGURED")
  return value
}

function validateLocalRendererUrl(value: string) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error("PDF_RENDERER_LOCAL_URL_INVALID")
  }
  const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"])
  if (url.protocol !== "http:" || !localHosts.has(url.hostname) || url.username || url.password) {
    throw new Error("PDF_RENDERER_LOCAL_URL_INVALID")
  }
  return url.toString()
}

export function resolvePdfRendererTargetFrom(input: {
  nodeEnv?: string
  localUrl?: string
  token?: string
  binding?: PdfRendererBinding
}): PdfRendererTarget {
  if (input.nodeEnv !== "production" && input.localUrl) {
    return {
      kind: "local",
      url: validateLocalRendererUrl(input.localUrl),
      token: requireToken(input.token),
    }
  }
  if (!input.binding || typeof input.binding.fetch !== "function") {
    throw new Error("PDF_RENDERER_SERVICE_BINDING_MISSING")
  }
  return {
    kind: "service-binding",
    binding: input.binding,
    token: requireToken(input.token),
  }
}

export async function resolvePdfRendererTarget(): Promise<PdfRendererTarget> {
  if (process.env.NODE_ENV !== "production" && process.env.PDF_WORKER_LOCAL_URL) {
    return resolvePdfRendererTargetFrom({
      nodeEnv: process.env.NODE_ENV,
      localUrl: process.env.PDF_WORKER_LOCAL_URL,
      token: process.env.PDF_RENDER_TOKEN,
    })
  }

  let env: CloudflareEnv
  try {
    env = (await getCloudflareContext({ async: true })).env
  } catch {
    throw new Error("PDF_RENDERER_SERVICE_BINDING_MISSING")
  }

  return resolvePdfRendererTargetFrom({
    nodeEnv: process.env.NODE_ENV,
    binding: env.PDF_RENDERER,
    token: env.PDF_RENDER_TOKEN,
  })
}
