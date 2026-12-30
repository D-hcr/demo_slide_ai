// /components/sidebar/Sidebar.tsx
"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import type { Session } from "next-auth"
import { useEffect, useRef, type ReactNode, type Ref } from "react"
import PanelHandle from "@/components/editor/PanelHandle"
import { setPanelOpen, usePanelLayout } from "@/components/editor/panelStore"
import { isSidebarShortcut } from "@/lib/ui/panelLayout"
import PresentationHistory from "./PresentationHistory"
import ProfileMenu from "./ProfileMenu"
import { NEW_PRESENTATION_HREF } from "./navigation"

/** The application menu with its divider; open or shut is remembered per user. */
export default function Sidebar({ user }: { user: Session["user"] }) {
  const userId = user?.id ?? ""
  const layout = usePanelLayout(userId)
  const { open, width } = layout.panels.sidebar
  const canToggle = !layout.stacked
  const searchRef = useRef<HTMLInputElement>(null)
  const wantsSearch = useRef(false)

  useEffect(() => {
    if (!canToggle) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSidebarShortcut(event)) return
      event.preventDefault()
      setPanelOpen(userId, "sidebar", !open)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [canToggle, open, userId])

  // The rail's search button opens the menu first and then goes to the field.
  useEffect(() => {
    if (!open || !wantsSearch.current) return
    wantsSearch.current = false
    searchRef.current?.focus()
  }, [open])

  return (
    <>
      <SidebarView
        user={user}
        open={open}
        width={width}
        canToggle={canToggle}
        searchRef={searchRef}
        onToggle={() => setPanelOpen(userId, "sidebar", !open)}
        onSearch={() => {
          wantsSearch.current = true
          setPanelOpen(userId, "sidebar", true)
        }}
      />
      {open ? <PanelHandle userId={userId} id="sidebar" width={width} /> : null}
    </>
  )
}

const SHORTCUT = "Ctrl/⌘ + B"

/** An icon of the rail with its name shown beside it on hover or keyboard focus. */
function RailItem({ tip, children }: { tip: string; children: ReactNode }) {
  return (
    <span className="group/tip relative flex justify-center">
      {children}
      <span role="tooltip" className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 hidden -translate-y-1/2 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs text-surface shadow-lg group-focus-within/tip:block group-hover/tip:block">
        {tip}
      </span>
    </span>
  )
}

const logo = <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent text-sm font-bold text-on-accent">S</span>

export function SidebarView({
  user,
  open,
  width,
  canToggle,
  onToggle,
  onSearch,
  searchRef,
}: {
  user: Session["user"]
  open: boolean
  width: number
  /** False on a phone, where the menu is always the rail. */
  canToggle: boolean
  onToggle: () => void
  onSearch: () => void
  searchRef?: Ref<HTMLInputElement>
}) {
  const pathname = usePathname()
  const icon = "ui-btn !h-8 !w-8 shrink-0 !px-0 text-base"
  const newPresentation = (
    <Link
      href={NEW_PRESENTATION_HREF}
      aria-label="Yeni sunum"
      title="Yeni sunum"
      aria-current={pathname === NEW_PRESENTATION_HREF ? "page" : undefined}
      className={icon}
    >
      <span aria-hidden="true">+</span>
    </Link>
  )

  if (!open) {
    return (
      <aside aria-label="Uygulama menüsü" data-state="collapsed" className="app-sidebar relative z-30 flex h-full min-h-0 w-16 shrink-0 flex-col items-center gap-2 border-r border-line bg-sidebar py-3">
        <RailItem tip="Slide AI Studio">
          <Link href="/" aria-label="Slide AI Studio" className="rounded-lg">{logo}</Link>
        </RailItem>
        {canToggle ? (
          <RailItem tip={`Menüyü aç (${SHORTCUT})`}>
            <button type="button" className={icon} aria-label="Kenar çubuğunu aç" aria-expanded={false} aria-keyshortcuts="Control+B Meta+B" onClick={onToggle}><span aria-hidden="true">›</span></button>
          </RailItem>
        ) : null}
        <RailItem tip="Yeni sunum">{newPresentation}</RailItem>
        {canToggle ? (
          <RailItem tip="Sunum ara">
            <button type="button" className={icon} aria-label="Sunum ara" onClick={onSearch}><span aria-hidden="true">⌕</span></button>
          </RailItem>
        ) : null}
        <RailItem tip="Sunumlar">
          <Link href="/presentations" aria-label="Sunumlar" aria-current={pathname === "/presentations" ? "page" : undefined} className={icon}><span aria-hidden="true">▤</span></Link>
        </RailItem>
        <div className="mt-auto w-full">
          <ProfileMenu user={user} compact />
        </div>
      </aside>
    )
  }

  return (
    <aside aria-label="Uygulama menüsü" data-state="expanded" className="app-sidebar flex h-full min-h-0 w-16 shrink-0 flex-col overflow-hidden border-r border-line bg-sidebar max-md:!w-16 md:w-[248px]" style={{ width }}>
      <div className="flex flex-col items-center gap-2 border-b border-line px-2 py-3 md:flex-row md:px-3">
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-2">
          {logo}
          <span className="hidden truncate text-sm font-semibold tracking-tight text-ink md:block">Slide AI Studio</span>
          <span className="sr-only md:hidden">Slide AI Studio</span>
        </Link>
        {newPresentation}
        {canToggle ? (
          <button type="button" className={`${icon} max-md:!hidden`} aria-label="Kenar çubuğunu daralt" aria-expanded aria-keyshortcuts="Control+B Meta+B" title={`Menüyü daralt (${SHORTCUT})`} onClick={onToggle}>
            <span aria-hidden="true">‹</span>
          </button>
        ) : null}
      </div>

      <PresentationHistory searchRef={searchRef} />

      <div className="mt-auto">
        <ProfileMenu user={user} />
      </div>
    </aside>
  )
}
