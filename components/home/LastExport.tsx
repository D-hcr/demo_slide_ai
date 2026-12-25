"use client"

import { useSyncExternalStore } from "react"
import Link from "next/link"
import { editorPath } from "@/components/sidebar/navigation"
import { LAST_EXPORT_KEY, parseLastExport } from "@/lib/ui/preferences"

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener)
  return () => window.removeEventListener("storage", listener)
}

function read() {
  try {
    return localStorage.getItem(LAST_EXPORT_KEY)
  } catch {
    return null
  }
}

export default function LastExport() {
  const record = parseLastExport(useSyncExternalStore(subscribe, read, () => null))
  if (!record) return <p className="mt-2 text-sm text-muted">Bu tarayıcıda henüz dışa aktarma yapılmadı.</p>
  return (
    <p className="mt-2 text-sm text-ink-2">
      <Link href={editorPath(record.deckId)} className="font-medium text-accent-ink underline underline-offset-4">{record.title}</Link>
      <span className="mt-1 block text-xs text-muted">
        {record.format.toUpperCase()} · {new Date(record.at).toLocaleString("tr-TR")}
      </span>
    </p>
  )
}
