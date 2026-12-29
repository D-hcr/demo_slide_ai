import type { ReactNode } from "react"

export type FileRowStatus = "selected" | "uploading" | "processing" | "ready" | "failed"

const STATUS: Record<FileRowStatus, { label: string; tone: string }> = {
  selected: { label: "Seçildi", tone: "bg-surface text-muted" },
  uploading: { label: "Yükleniyor", tone: "bg-accent-soft text-accent-ink" },
  processing: { label: "İşleniyor", tone: "bg-accent-soft text-accent-ink" },
  ready: { label: "Hazır", tone: "bg-success-soft text-success" },
  failed: { label: "Hata", tone: "bg-danger-soft text-danger" },
}

export const fileSize = (bytes: number) => bytes < 1024 * 1024
  ? `${Math.max(1, Math.round(bytes / 1024))} KB`
  : `${(bytes / 1024 / 1024).toFixed(1)} MB`

/** One picked or uploaded file: name, size, state, progress and its actions. */
export default function FileRow({ name, size, status, progress, error, children }: {
  name: string
  size?: number
  status: FileRowStatus
  /** Upload percentage, shown while uploading. */
  progress?: number
  error?: string
  /** Buttons at the end of the row. */
  children?: ReactNode
}) {
  const uploading = status === "uploading" && progress !== undefined
  return (
    <li className="rounded-lg border border-line bg-subtle px-2 py-1.5">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-ink" title={name}>{name}</span>
        {size === undefined ? null : <span className="shrink-0 text-muted">{fileSize(size)}</span>}
        <span className={`shrink-0 rounded-full px-2 py-0.5 font-semibold ${STATUS[status].tone}`}>
          {uploading ? `Yükleniyor %${progress}` : STATUS[status].label}
        </span>
        {children}
      </div>
      {error ? <p className="mt-1 text-danger">{error}</p> : null}
      {uploading && !error ? <progress className="mt-1 h-1 w-full" max={100} value={progress} aria-label={`${name} yükleniyor`} /> : null}
    </li>
  )
}
