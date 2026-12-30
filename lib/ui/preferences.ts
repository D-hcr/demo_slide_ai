/** Small per-browser conveniences. Nothing here is part of a document. */
export const LAST_EXPORT_KEY = "slide-ai:last-export"

export type LastExport = {
  deckId: string
  title: string
  format: "pdf" | "pptx"
  at: string
}

type WritableStorage = Pick<Storage, "setItem">

export function parseLastExport(raw: string | null): LastExport | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<LastExport>
    if (typeof value.deckId !== "string" || typeof value.title !== "string" || typeof value.at !== "string") return null
    if (value.format !== "pdf" && value.format !== "pptx") return null
    if (Number.isNaN(Date.parse(value.at))) return null
    return { deckId: value.deckId, title: value.title, format: value.format, at: value.at }
  } catch {
    return null
  }
}

export function writeLastExport(storage: WritableStorage, record: LastExport) {
  try {
    storage.setItem(LAST_EXPORT_KEY, JSON.stringify(record))
  } catch {
    // The download already happened; only the reminder is lost.
  }
}
