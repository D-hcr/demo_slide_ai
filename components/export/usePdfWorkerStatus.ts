"use client"

import { useCallback, useEffect, useState } from "react"

export type PdfWorkerStatus = "checking" | "ready" | "unavailable"

export const PDF_WORKER_LABELS: Record<PdfWorkerStatus, string> = {
  checking: "PDF worker kontrol ediliyor",
  ready: "PDF hazır",
  unavailable: "PDF worker çalışmıyor",
}

export const PDF_WORKER_HELP = "PDF için “npm --prefix workers/pdf-renderer run dev” komutunu çalıştırın. PPTX indirme bundan etkilenmez."

export async function fetchPdfWorkerStatus(fetcher: typeof fetch = fetch): Promise<PdfWorkerStatus> {
  try {
    const response = await fetcher("/api/export/pdf/health", { cache: "no-store" })
    if (!response.ok) return "unavailable"
    const body = await response.json() as { status?: unknown }
    return body.status === "ready" ? "ready" : "unavailable"
  } catch {
    return "unavailable"
  }
}

/** A worker that is down is asked again soon, so the editor notices when it comes up. */
export const pdfPollInterval = (status: PdfWorkerStatus) => status === "unavailable" ? 5_000 : 30_000

/** Checks on mount, on window focus and then regularly. */
export function usePdfWorkerStatus() {
  const [status, setStatus] = useState<PdfWorkerStatus>("checking")

  const check = useCallback(async () => {
    setStatus("checking")
    setStatus(await fetchPdfWorkerStatus())
  }, [])

  const refresh = useCallback(() => {
    void fetchPdfWorkerStatus().then(setStatus)
  }, [])

  useEffect(() => {
    refresh()
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  }, [refresh])

  const interval = pdfPollInterval(status)
  useEffect(() => {
    const timer = setInterval(refresh, interval)
    return () => clearInterval(timer)
  }, [interval, refresh])

  return { status, check }
}
