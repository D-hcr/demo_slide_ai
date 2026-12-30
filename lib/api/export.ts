/** Downloading a presentation from the export endpoints, with the response checked first. */
import { readApiError } from "./clientError"

export type ExportKind = "pdf" | "pptx"

const MIME: Record<ExportKind, string> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}

export function safeFilename(name: string) {
  const base = (name || "sunum").trim()
  const cleaned = base.replace(/[\/\\:*?"<>|]+/g, "-")
  return cleaned.slice(0, 120) || "sunum"
}

async function downloadFile(args: {
  url: string
  filename: string
  expectedMime: string
}) {
  // The browser's own network error is in English and says nothing useful.
  const res = await fetch(args.url, { method: "GET", cache: "no-store" }).catch(() => {
    throw new Error("Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin.")
  })

  // API bazen JSON error döndürüyor olabilir
  if (!res.ok) {
    throw new Error(await readApiError(res, "Dışa aktarma başarısız oldu."))
  }

  const contentType = (res.headers.get("content-type") ?? "").toLowerCase()
  if (!contentType.startsWith(args.expectedMime.toLowerCase())) {
    throw new Error("Sunucu dosya yerine geçersiz bir yanıt döndürdü.")
  }
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (args.expectedMime === "application/pdf") {
    const signature = new TextDecoder().decode(bytes.slice(0, 5))
    if (signature !== "%PDF-") throw new Error("PDF dosyası doğrulanamadı.")
  } else if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error("PPTX dosyası doğrulanamadı.")
  }
  const finalBlob = new Blob([bytes], { type: args.expectedMime })

  const href = URL.createObjectURL(finalBlob)
  const a = document.createElement("a")
  a.href = href
  a.download = args.filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Revoking immediately can cancel the download before the browser reads the blob.
  setTimeout(() => URL.revokeObjectURL(href), 60_000)
}

/** `version` pins the revision the editor saved; without it the latest one is exported. */
export function downloadPresentation(args: { id: string; title: string; kind: ExportKind; version?: number }) {
  const query = args.version ? `?version=${args.version}` : ""
  return downloadFile({
    url: `/api/documents/${args.id}/export/${args.kind}${query}`,
    filename: `${safeFilename(args.title)}.${args.kind}`,
    expectedMime: MIME[args.kind],
  })
}
