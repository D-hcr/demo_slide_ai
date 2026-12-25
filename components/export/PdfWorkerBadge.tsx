"use client"

import { PDF_WORKER_HELP, PDF_WORKER_LABELS, type PdfWorkerStatus } from "./usePdfWorkerStatus"

const TONES: Record<PdfWorkerStatus, string> = {
  checking: "border-line bg-subtle text-muted",
  ready: "border-success/40 bg-success-soft text-success",
  unavailable: "border-warning/40 bg-warning-soft text-warning",
}

export default function PdfWorkerBadge({ status, onRecheck }: { status: PdfWorkerStatus; onRecheck: () => void }) {
  return (
    <button
      type="button"
      onClick={onRecheck}
      title={status === "unavailable" ? PDF_WORKER_HELP : "Yeniden kontrol et"}
      className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONES[status]}`}
    >
      <span aria-hidden="true">● </span>
      {PDF_WORKER_LABELS[status]}
    </button>
  )
}
