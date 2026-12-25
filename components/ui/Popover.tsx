"use client"

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { placePopup } from "@/lib/ui/listbox"

/** A button with a panel of its own; Escape and outside clicks close it. */
export default function Popover({
  label,
  trigger,
  children,
  width = 240,
  height = 320,
  className = "ui-btn",
  onClose,
}: {
  label: string
  trigger: ReactNode
  children: ReactNode
  width?: number
  height?: number
  className?: string
  onClose?: () => void
}) {
  const panelId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<CSSProperties>({})
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  const close = useCallback(() => {
    setOpen(false)
    onCloseRef.current?.()
  }, [])

  const place = useCallback(() => {
    const anchor = triggerRef.current?.getBoundingClientRect()
    if (!anchor) return
    setPosition(placePopup(anchor, { width: window.innerWidth, height: window.innerHeight }, { height, width }))
  }, [height, width])

  useLayoutEffect(() => {
    if (open) place()
  }, [open, place])

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) close()
    }
    window.addEventListener("pointerdown", closeOutside)
    window.addEventListener("resize", place)
    return () => {
      window.removeEventListener("pointerdown", closeOutside)
      window.removeEventListener("resize", place)
    }
  }, [close, open, place])

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        className={className}
      >
        {trigger}
      </button>
      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label={label}
          className="ui-popup !p-3"
          style={{ ...position, width }}
          onKeyDown={(event) => {
            // A dropdown inside the panel handles its own Escape first.
            if (event.key !== "Escape" || event.defaultPrevented) return
            event.preventDefault()
            close()
            triggerRef.current?.focus()
          }}
        >
          {children}
        </div>
      ) : null}
    </>
  )
}
