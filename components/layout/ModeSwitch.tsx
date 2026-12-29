"use client"

import type { MouseEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { editorPath } from "@/components/sidebar/navigation"

/** The two ways of working: the plain chat, and the slide editor behind it. */
export default function ModeSwitch({ mode, deckId, beforeLeave }: {
  mode: "quick" | "advanced"
  deckId?: string
  /** Saves pending edits; false keeps the user on the page. */
  beforeLeave?: () => Promise<boolean>
}) {
  const router = useRouter()
  const items = [
    { key: "quick", label: "Hızlı oluştur", href: deckId ? `/?sunum=${encodeURIComponent(deckId)}` : "/" },
    // Without a presentation there is nothing to edit yet: pick one from the list.
    { key: "advanced", label: "Gelişmiş düzenle", href: deckId ? `${editorPath(deckId)}?panel=acik` : "/presentations" },
  ]

  async function leave(event: MouseEvent, href: string) {
    // A new tab or window keeps this page, so nothing has to be saved first.
    if (!beforeLeave || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    if (await beforeLeave()) router.push(href)
  }

  return (
    <nav aria-label="Kullanım modu" className="inline-flex shrink-0 rounded-full border border-line bg-subtle p-0.5 text-xs font-semibold">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.key === mode ? "page" : undefined}
          onClick={(event) => { if (item.key !== mode) void leave(event, item.href) }}
          className={`whitespace-nowrap rounded-full px-3 py-1 ${item.key === mode ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  )
}
