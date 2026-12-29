"use client"

import type { KnowledgeFile, SourceMode } from "@/lib/knowledge/shared"
import FileRow from "./FileRow"

export type PendingUpload = { key: string; fileName: string; progress: number; error?: string }

/** Uploaded files and where answers come from. */
export default function KnowledgePanel({
  files,
  uploads,
  mode,
  onModeChange,
  onRemove,
  onDismiss,
  onInsertImage,
  onBuildDeck,
  notice,
  busy,
  wordSearchOnly,
}: {
  files: KnowledgeFile[]
  uploads: PendingUpload[]
  mode: SourceMode
  onModeChange: (mode: SourceMode) => void
  onRemove: (file: KnowledgeFile) => void
  onDismiss: (key: string) => void
  /** Absent while there is no slide to put a picture on. */
  onInsertImage?: (file: KnowledgeFile) => void
  /** Absent where the deck was just built from these files. */
  onBuildDeck?: () => void
  notice?: string
  busy?: boolean
  /** No embedding provider: files are searched by the question's words. */
  wordSearchOnly?: boolean
}) {
  const documents = files.filter((file) => file.kind === "document")
  const ready = documents.some((file) => file.status === "ready")

  return (
    <section aria-label="Kaynaklar" className="border-t border-line bg-surface px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          role="status"
          className={`rounded-full px-2.5 py-0.5 font-semibold ${documents.length && mode === "sources" ? "bg-accent-soft text-accent-ink" : "bg-subtle text-muted"}`}
        >
          {documents.length && mode === "sources" ? "Kaynaklara dayalı mod" : "Genel bilgi modu"}
        </span>
        {documents.length ? (
          <label className="flex cursor-pointer items-center gap-1.5 text-ink-2">
            <input
              type="checkbox"
              checked={mode === "sources"}
              onChange={(event) => onModeChange(event.target.checked ? "sources" : "general")}
            />
            Yalnızca kaynaklardan cevapla
          </label>
        ) : null}
      </div>

      {wordSearchOnly && documents.length ? (
        <p className="mt-1 text-muted" title="Embedding sağlayıcısı yapılandırılmadığı için eş anlamlı veya başka dildeki ifadeler bulunamayabilir.">
          Arama: kelime eşleşmesi
        </p>
      ) : null}

      {notice ? <p role="alert" className="mt-2 rounded-lg border border-warning/40 bg-warning-soft px-2 py-1 text-warning">{notice}</p> : null}

      {files.length || uploads.length ? (
        <ul aria-label="Yüklenen dosyalar" className="mt-2 max-h-40 space-y-1 overflow-y-auto">
          {uploads.map((upload) => (
            <FileRow key={upload.key} name={upload.fileName} status={upload.error ? "failed" : "uploading"} progress={upload.progress} error={upload.error}>
              {upload.error ? (
                <button type="button" className="ui-btn !px-1.5 !py-0.5" aria-label={`${upload.fileName} uyarısını kapat`} onClick={() => onDismiss(upload.key)}>✕</button>
              ) : null}
            </FileRow>
          ))}
          {files.map((file) => (
            <FileRow key={file.id} name={file.fileName} size={file.fileSize} status={file.status} error={file.errorMessage}>
              {file.kind === "image" && onInsertImage ? (
                <button type="button" className="ui-btn !px-1.5 !py-0.5" disabled={busy} onClick={() => onInsertImage(file)}>Slayta ekle</button>
              ) : null}
              <button type="button" className="ui-btn !px-1.5 !py-0.5" aria-label={`${file.fileName} dosyasını kaldır`} onClick={() => onRemove(file)}>✕</button>
            </FileRow>
          ))}
        </ul>
      ) : null}

      {ready && onBuildDeck ? (
        <button type="button" className="ui-btn mt-2 w-full" disabled={busy} onClick={onBuildDeck}>
          Bu dokümana göre sunum oluştur
        </button>
      ) : null}
    </section>
  )
}
