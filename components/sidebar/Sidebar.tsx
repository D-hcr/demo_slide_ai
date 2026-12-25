// /components/sidebar/Sidebar.tsx
"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import type { Session } from "next-auth"
import PresentationHistory from "./PresentationHistory"
import ProfileMenu from "./ProfileMenu"
import { NEW_PRESENTATION_HREF } from "./navigation"

/** Logo, new presentation, searchable history and the account button; everything else lives in the account menu. */
export default function Sidebar({ user }: { user: Session["user"] }) {
  const pathname = usePathname()

  return (
    <aside className="app-sidebar flex h-full min-h-0 w-14 shrink-0 flex-col overflow-hidden border-r border-line bg-sidebar md:w-[248px]">
      <div className="flex flex-col items-center gap-2 border-b border-line px-2 py-3 md:flex-row md:px-3">
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-2">
          <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent text-sm font-bold text-on-accent">S</span>
          <span className="hidden truncate text-sm font-semibold tracking-tight text-ink md:block">Slide AI Studio</span>
          <span className="sr-only md:hidden">Slide AI Studio</span>
        </Link>
        <Link
          href={NEW_PRESENTATION_HREF}
          aria-label="Yeni sunum"
          title="Yeni sunum"
          aria-current={pathname === NEW_PRESENTATION_HREF ? "page" : undefined}
          className="ui-btn !h-8 !w-8 shrink-0 !px-0 text-base"
        >
          <span aria-hidden="true">+</span>
        </Link>
      </div>

      <PresentationHistory />

      <div className="mt-auto">
        <ProfileMenu user={user} />
      </div>
    </aside>
  )
}
