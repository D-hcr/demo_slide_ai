"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useState, type Ref } from "react"
import { usePresentations } from "@/components/layout/presentations-context"
import { updatedLabel, visiblePresentations } from "@/lib/ui/presentationList"
import { editorPath } from "./navigation"
import { usePresentationActions } from "./usePresentationActions"

/** The sidebar's history of presentations, newest first. */
export default function PresentationHistory({ searchRef }: { searchRef?: Ref<HTMLInputElement> }) {
  const pathname = usePathname()
  const { presentations } = usePresentations()
  const { error, rename, duplicate, remove } = usePresentationActions()
  const [query, setQuery] = useState("")
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null)
  const items = visiblePresentations(presentations, query)

  function commitRename() {
    if (!editing) return
    const next = editing.title.trim()
    const current = presentations.find((item) => item.id === editing.id)
    setEditing(null)
    if (next && next !== current?.title) void rename(editing.id, next)
  }

  const action = "rounded px-1.5 py-0.5 text-xs text-ink-2 hover:bg-surface hover:text-ink"

  return (
    <section aria-label="Sunum geçmişi" className="hidden min-h-0 flex-1 flex-col md:flex">
      <div className="p-2">
        <input
          ref={searchRef}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Sunum ara"
          placeholder="Sunum ara…"
          className="ui-input"
        />
      </div>
      {error ? <p role="alert" className="px-3 pb-1 text-xs text-danger">{error}</p> : null}
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {items.map((item) => {
          const href = editorPath(item.id)
          const active = pathname === href
          return (
            <li key={item.id} className={`group rounded-lg px-2 py-1.5 ${active ? "bg-accent-soft ring-1 ring-accent/40" : "hover:bg-subtle"}`}>
              {editing?.id === item.id ? (
                <input
                  autoFocus
                  aria-label="Yeni başlık"
                  value={editing.title}
                  maxLength={200}
                  onChange={(event) => setEditing({ id: item.id, title: event.target.value })}
                  onBlur={commitRename}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitRename()
                    if (event.key === "Escape") setEditing(null)
                  }}
                  className="ui-input"
                />
              ) : (
                <>
                  <Link href={href} aria-current={active ? "page" : undefined} title={item.title} className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      title={item.themeLabel}
                      className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-line-strong"
                      style={{ background: item.themeColor }}
                    />
                    <span className={`min-w-0 flex-1 truncate text-sm ${active ? "font-semibold text-accent-ink" : "text-ink"}`}>{item.title}</span>
                  </Link>
                  <div className="flex h-6 items-center pl-4">
                    <span className="truncate text-xs text-muted group-focus-within:hidden group-hover:hidden" suppressHydrationWarning>
                      {updatedLabel(item.updatedAt)}
                    </span>
                    <div className="-ml-1.5 hidden items-center group-focus-within:flex group-hover:flex">
                      <Link href={href} className={action}>Aç</Link>
                      <button type="button" className={action} aria-label={`Yeniden adlandır: ${item.title}`} title="Yeniden adlandır" onClick={() => setEditing({ id: item.id, title: item.title })}>Adlandır</button>
                      <button type="button" className={action} aria-label={`Çoğalt: ${item.title}`} onClick={() => void duplicate(item.id)}>Çoğalt</button>
                      <button type="button" className={`${action} !text-danger`} aria-label={`Sil: ${item.title}`} onClick={() => void remove(item.id, item.title)}>Sil</button>
                    </div>
                  </div>
                </>
              )}
            </li>
          )
        })}
        {items.length === 0 ? (
          <li className="px-2 py-3 text-xs text-muted">{presentations.length ? "Eşleşen sunum yok." : "Henüz sunum yok."}</li>
        ) : null}
      </ul>
    </section>
  )
}
