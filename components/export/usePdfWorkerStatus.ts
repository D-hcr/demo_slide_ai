"use client"

import { useCallback, useEffect, useState } from "react"

export type PdfWorkerStatus = "checking" | "ready" | "unavailable"

export const PDF_WORKER_LABELS: Record<PdfWorkerStatus, string> = {
  checking: "PDF worker kontrol ediliyor",
  ready: "PDF worker hazır",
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

/** Checks on mount, on window focus and every 30 seconds, so a restarted worker is noticed. */
export function usePdfWorkerStatus() {
  const [status, setStatus] = useState<PdfWorkerStatus>("checking")

  const check = useCallback(async () => {
    setStatus(await fetchPdfWorkerStatus())
  }, [])

  useEffect(() => {
    let cancelled = false
    const run = () => {
      void fetchPdfWorkerStatus().then((next) => {
        if (!cancelled) setStatus(next)
      })
    }
    run()
    const timer = setInterval(run, 30_000)
    window.addEventListener("focus", run)
    return () => {
      cancelled = true
      clearInterval(timer)
      window.removeEventListener("focus", run)
    }
  }, [])

  return { status, check }
}
