"use client"

import Link from "next/link"
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react"
import { nextIndex, placePopup } from "@/lib/ui/listbox"
import type { SlideTheme } from "@/types/slide"

export type ThemeChoice = {
  /** A built-in name, or `custom:<id>` for one of the user's themes. */
  key: string
  label: string
  theme: SlideTheme
}

function swatches(theme: SlideTheme) {
  const { canvasBackground, primaryText, accent, accentSecondary } = theme.tokens
  return [canvasBackground, primaryText, accent, accentSecondary]
}

function Swatches({ theme }: { theme: SlideTheme }) {
  return (
    <span className="flex gap-0.5" aria-hidden="true">
      {swatches(theme).map((color, index) => (
        <span key={index} className="h-4 w-4 rounded-full ring-1 ring-line-strong" style={{ background: color }} />
      ))}
    </span>
  )
}

/** A miniature of what the theme does to a slide: background, heading type, accent and card. */
function Preview({ theme }: { theme: SlideTheme }) {
  const tokens = theme.tokens
  return (
    <span className="block h-20 w-full overflow-hidden rounded-md p-2" style={{ background: tokens.canvasBackground }}>
      <span className="block text-sm leading-4" style={{ color: tokens.primaryText, fontFamily: tokens.headingFont, fontWeight: tokens.headingWeight }}>
        Başlık Aa
      </span>
      <span className="mt-1 block h-1 w-8 rounded-full" style={{ background: tokens.accent }} />
      <span className="mt-2 flex gap-1.5">
        {[tokens.accent, tokens.accentSecondary].map((color, index) => (
          <span
            key={index}
            className="block h-7 flex-1"
            style={{
              background: tokens.surface,
              borderRadius: Math.min(8, tokens.radius / 2),
              borderTop: `2px solid ${color}`,
              boxShadow: "0 1px 3px rgba(15,23,42,0.12)",
            }}
          />
        ))}
      </span>
    </span>
  )
}

export default function ThemePicker({
  choices,
  value,
  onChange,
  panel,
  onClose,
}: {
  choices: ThemeChoice[]
  /** The deck's current theme; it may be a copy that is no longer in the library. */
  value: ThemeChoice
  onChange: (choice: ThemeChoice) => void
  /** Extra editor under the themes, such as the colour palette. */
  panel?: ReactNode
  /** Called whenever the popover closes, to drop an unsaved preview. */
  onClose?: () => void
}) {
  const [open, setOpen] = useState(false)
  // Fixed to the window, so the toolbar line it sits in cannot cut it off.
  const [position, setPosition] = useState<CSSProperties>({})
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const options = () => Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("[role=option]") ?? [])

  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) onCloseRef.current?.()
    wasOpen.current = open
  }, [open])

  useEffect(() => {
    if (!open) return
    const all = options()
    ;(all.find((option) => option.getAttribute("aria-selected") === "true") ?? all[0])?.focus()
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener("pointerdown", closeOutside)
    return () => window.removeEventListener("pointerdown", closeOutside)
  }, [open])

  function onKeyDown(event: KeyboardEvent) {
    if (!open || event.defaultPrevented) return
    if (event.key === "Escape") {
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
      return
    }
    // Inside the palette editor, Tab and the arrows belong to its fields.
    if (event.target !== triggerRef.current && !listRef.current?.contains(event.target as Node)) return
    if (event.key === "Tab") return panel ? undefined : setOpen(false)
    const all = options()
    const current = all.indexOf(document.activeElement as HTMLButtonElement)
    const key = event.key === "ArrowRight" ? "ArrowDown" : event.key === "ArrowLeft" ? "ArrowUp" : event.key
    const next = nextIndex(key, current, all.length)
    if (next === null) return
    event.preventDefault()
    all[next].focus()
  }

  return (
    <div ref={rootRef} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Tema: ${value.label}`}
        onClick={() => {
          const anchor = triggerRef.current?.getBoundingClientRect()
          if (!open && anchor) setPosition(placePopup(anchor, { width: window.innerWidth, height: window.innerHeight }, { height: window.innerHeight * 0.75, width: 380 }))
          setOpen(!open)
        }}
        className="ui-select !w-auto"
      >
        <Swatches theme={value.theme} />
        <span className="max-w-40 truncate">{value.label}</span>
        <span className="text-muted" aria-hidden="true">▾</span>
      </button>

      {open ? (
        <div className="ui-popup whitespace-normal !p-3" style={position}>
          <div ref={listRef} role="listbox" aria-label="Sunum teması" className="grid grid-cols-2 gap-2">
            {choices.map((choice) => {
              const selected = choice.key === value.key
              return (
                <button
                  key={choice.key}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    setOpen(false)
                    triggerRef.current?.focus()
                    onChange(choice)
                  }}
                  className={`rounded-lg border p-1.5 text-left ${selected ? "border-accent bg-accent-soft ring-2 ring-accent/40" : "border-line hover:border-accent"}`}
                >
                  <Preview theme={choice.theme} />
                  <span className="mt-1.5 flex items-center justify-between gap-2 px-0.5 text-xs font-medium text-ink-2">
                    <span className="truncate">{choice.label}</span>
                    <Swatches theme={choice.theme} />
                  </span>
                </button>
              )
            })}
          </div>
          {panel}
          <Link href="/settings#tema-studio" className="mt-3 block text-xs font-medium text-accent-ink hover:underline">
            Tema stüdyosunu aç
          </Link>
        </div>
      ) : null}
    </div>
  )
}
