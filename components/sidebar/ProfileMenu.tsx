"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react"
import { signOut } from "next-auth/react"
import type { Session } from "next-auth"
import { useAppTheme } from "@/components/theme/useAppTheme"
import type { AppThemePreference } from "@/lib/ui/appTheme"
import { nextIndex } from "@/lib/ui/listbox"
import { isActiveDestination, PROFILE_MENU_LINKS } from "./navigation"
import UserProfile from "./UserProfile"

/** The application has no paid plans; the menu says so instead of inventing one. */
export const PLAN_LABEL = "Ücretsiz (ücretli plan yok)"

const THEMES: Array<{ value: AppThemePreference; label: string; icon: string }> = [
  { value: "light", label: "Açık", icon: "☀" },
  { value: "dark", label: "Koyu", icon: "☾" },
  { value: "system", label: "Sistem", icon: "◐" },
]

export default function ProfileMenu({ user, defaultOpen = false, compact = false }: { user: Session["user"]; defaultOpen?: boolean; compact?: boolean }) {
  const pathname = usePathname()
  const { preference, setPreference } = useAppTheme()
  const [open, setOpen] = useState(defaultOpen)
  const [position, setPosition] = useState<CSSProperties>({})
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])

  function show() {
    const rect = triggerRef.current?.getBoundingClientRect()
    // The menu opens upwards, over the sidebar, and scrolls if the window is short.
    if (rect) setPosition({ left: Math.max(8, rect.left), bottom: window.innerHeight - rect.top + 6, maxHeight: rect.top - 14 })
    setOpen(true)
  }

  function close(returnFocus: boolean) {
    setOpen(false)
    if (returnFocus) triggerRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    items()[0]?.focus()
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) setOpen(false)
    }
    const onResize = () => setOpen(false)
    window.addEventListener("pointerdown", onPointerDown)
    window.addEventListener("resize", onResize)
    return () => {
      window.removeEventListener("pointerdown", onPointerDown)
      window.removeEventListener("resize", onResize)
    }
  }, [open])

  function onKeyDown(event: KeyboardEvent) {
    if (!open) return
    if (event.key === "Escape") {
      event.preventDefault()
      return close(true)
    }
    if (event.key === "Tab") return close(false)
    const all = items()
    const next = nextIndex(event.key, all.indexOf(document.activeElement as HTMLElement), all.length)
    if (next === null) return
    event.preventDefault()
    all[next].focus()
  }

  return (
    <div className="shrink-0 border-t border-line p-2" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Profil menüsü"
        title={compact ? "Profil" : undefined}
        onClick={() => (open ? close(false) : show())}
        className={`ui-menu-item justify-center ${compact ? "!px-0" : "md:justify-start"} ${open ? "!bg-subtle" : ""}`}
      >
        <UserProfile name={user?.name} email={user?.email} image={user?.image} compact={compact} />
        {compact ? null : <span aria-hidden="true" className="hidden text-muted md:inline">⋯</span>}
      </button>

      {open ? (
        <div ref={menuRef} role="menu" aria-label="Profil menüsü" className="ui-popup w-64" style={position}>
          <div role="none" className="px-2.5 py-2">
            <p className="truncate text-sm font-semibold text-ink">{user?.name ?? "Kullanıcı"}</p>
            <p className="truncate text-xs text-muted">{user?.email}</p>
            <p className="mt-1 text-xs text-muted">Plan: {PLAN_LABEL}</p>
          </div>
          <div role="separator" className="my-1 border-t border-line" />
          {PROFILE_MENU_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              role="menuitem"
              tabIndex={-1}
              aria-current={isActiveDestination(item.href, pathname) ? "page" : undefined}
              onClick={() => close(false)}
              className="ui-menu-item"
            >
              <span aria-hidden="true" className="w-4 text-center">{item.icon}</span>
              {item.label}
            </Link>
          ))}
          <div role="separator" className="my-1 border-t border-line" />
          <div role="group" aria-label="Uygulama teması">
            <p role="none" className="px-2.5 py-1 text-xs font-medium text-muted">Tema</p>
            {THEMES.map((option) => (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                aria-checked={preference === option.value}
                onClick={() => setPreference(option.value)}
                className="ui-menu-item"
              >
                <span aria-hidden="true" className="w-4 text-center">{option.icon}</span>
                <span className="flex-1">{option.label}</span>
                <span aria-hidden="true">{preference === option.value ? "✓" : ""}</span>
              </button>
            ))}
          </div>
          <div role="separator" className="my-1 border-t border-line" />
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => signOut()} className="ui-menu-item !text-danger">
            <span aria-hidden="true" className="w-4 text-center">⎋</span>
            Çıkış
          </button>
        </div>
      ) : null}
    </div>
  )
}
