"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"

/** Taller than the tallest control: content higher than this has wrapped. */
const ONE_LINE = 40
/** Lists and panels opened by a tool; they float and are not part of the row. */
const FLOATING = ".ui-popup,[role=listbox],[role=dialog]"

/** Classes for a group of tools whose items may move to a further line. */
export const TOOL_GROUP = "flex w-full flex-wrap items-center gap-x-1 gap-y-2"

/**
 * One line of tools that never cuts a control in half and never grows. What does not
 * fit wraps onto lines that are hidden whole; "⋯", or reaching one of those controls
 * with the keyboard, shows every line over the content below, so nothing moves.
 */
export default function OverflowRow({ label, children, end }: {
  /** Names the "⋯" button. */
  label: string
  children: ReactNode
  /** Stays at the right end, whatever fits. */
  end?: ReactNode
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  const [open, setOpen] = useState(false)
  // Other tools in the row (selection dropped, say) start closed.
  const [shownLabel, setShownLabel] = useState(label)
  if (shownLabel !== label) {
    setShownLabel(label)
    setOpen(false)
  }

  const wrapped = (element: Element) => {
    const content = contentRef.current
    return Boolean(content) && element.getBoundingClientRect().top - content!.getBoundingClientRect().top > ONE_LINE - 8
  }

  useEffect(() => {
    const content = contentRef.current
    if (!content) return
    const observer = new ResizeObserver(() => {
      const more = content.offsetHeight > ONE_LINE
      setOverflowing(more)
      if (!more) setOpen(false)
    })
    observer.observe(content)
    // Listened to on the element itself, because the picture tools arrive through a portal.
    const reveal = (event: FocusEvent) => {
      const target = event.target as Element
      if (!target.closest(FLOATING) && wrapped(target)) setOpen(true)
    }
    content.addEventListener("focusin", reveal)
    return () => {
      observer.disconnect()
      content.removeEventListener("focusin", reveal)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      // An open list or colour panel closes first.
      if (event.key !== "Escape" || event.defaultPrevented) return
      event.preventDefault()
      setOpen(false)
      moreRef.current?.focus()
    }
    // Capture: the canvas keeps its own pointer events from reaching the window.
    window.addEventListener("pointerdown", outside, true)
    window.addEventListener("focusin", outside)
    window.addEventListener("keydown", escape)
    return () => {
      window.removeEventListener("pointerdown", outside, true)
      window.removeEventListener("focusin", outside)
      window.removeEventListener("keydown", escape)
    }
  }, [open])

  return (
    <div ref={rootRef} className="flex min-w-0 items-center gap-1">
      <div className="relative h-[38px] min-w-0 flex-1">
        {/* The open state only adds a shadow and background: the same width, so nothing rewraps. */}
        <div data-open={open || undefined} className={open ? "absolute -inset-x-1 top-0 z-40 rounded-lg bg-surface px-1 py-1 shadow-app ring-1 ring-line-strong" : "h-[38px] overflow-clip py-1"}>
          <div ref={contentRef} className="whitespace-nowrap">{children}</div>
        </div>
      </div>
      {overflowing ? (
        <button
          ref={moreRef}
          type="button"
          className="ui-btn shrink-0"
          aria-label={`${label}: diğer araçlar`}
          title="Sığmayan araçları göster"
          aria-expanded={open}
          onClick={(event) => {
            const next = !open
            setOpen(next)
            // Opened with the keyboard: continue with the first control that was hidden.
            if (next && event.detail === 0) {
              const hidden = [...contentRef.current!.querySelectorAll<HTMLElement>("button:not(:disabled),input")].find(wrapped)
              hidden?.focus()
            }
          }}
        >
          ⋯
        </button>
      ) : null}
      {end}
    </div>
  )
}
