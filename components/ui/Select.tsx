"use client"

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react"
import { nextIndex, placePopup, typeAhead } from "@/lib/ui/listbox"

export type SelectOption = { value: string; label: string; hint?: string }

const OPTION_HEIGHT = 36

/** A dropdown drawn with the app's own tokens; native popups ignore the app theme. */
export default function Select({
  id,
  value,
  options,
  onChange,
  "aria-label": ariaLabel,
  className = "",
  disabled = false,
}: {
  id?: string
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  "aria-label"?: string
  className?: string
  disabled?: boolean
}) {
  const listId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const typedRef = useRef({ text: "", at: 0 })
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [position, setPosition] = useState<CSSProperties>({})
  const selectedIndex = options.findIndex((option) => option.value === value)

  const place = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    setPosition(placePopup(
      trigger.getBoundingClientRect(),
      { width: window.innerWidth, height: window.innerHeight },
      { height: Math.min(320, options.length * OPTION_HEIGHT + 10) },
    ))
  }, [options.length])

  useLayoutEffect(() => {
    if (open) place()
  }, [open, place])

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!triggerRef.current?.contains(target) && !listRef.current?.contains(target)) setOpen(false)
    }
    window.addEventListener("pointerdown", closeOutside)
    window.addEventListener("resize", place)
    // Capture phase: any scrolling panel moves the trigger.
    window.addEventListener("scroll", place, true)
    return () => {
      window.removeEventListener("pointerdown", closeOutside)
      window.removeEventListener("resize", place)
      window.removeEventListener("scroll", place, true)
    }
  }, [open, place])

  useEffect(() => {
    if (!open || active < 0) return
    listRef.current?.children[active]?.scrollIntoView({ block: "nearest" })
  }, [active, open])

  function show() {
    setActive(selectedIndex < 0 ? 0 : selectedIndex)
    setOpen(true)
  }

  function choose(index: number) {
    const option = options[index]
    setOpen(false)
    if (option && option.value !== value) onChange(option.value)
  }

  function onKeyDown(event: KeyboardEvent) {
    if (disabled) return
    if (event.key === "Escape") {
      if (!open) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      return
    }
    if (event.key === "Tab") return setOpen(false)
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      if (open) choose(active)
      else show()
      return
    }
    const next = nextIndex(event.key, open ? active : selectedIndex, options.length)
    if (next !== null) {
      event.preventDefault()
      if (!open) show()
      else setActive(next)
      return
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now()
      const typed = typedRef.current
      typed.text = now - typed.at > 600 ? event.key : typed.text + event.key
      typed.at = now
      const match = typeAhead(options.map((option) => option.label), typed.text, open ? active : selectedIndex)
      if (match === null) return
      if (open) setActive(match)
      else choose(match)
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
        className={`ui-select ${className}`}
      >
        <span className="min-w-0 flex-1 truncate text-left">{options[selectedIndex]?.label ?? "Seçin"}</span>
        <span aria-hidden="true" className="text-muted">▾</span>
      </button>
      {open ? (
        <ul ref={listRef} id={listId} role="listbox" aria-label={ariaLabel} className="ui-popup" style={position}>
          {options.map((option, index) => (
            <li
              key={option.value}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === selectedIndex}
              data-active={index === active || undefined}
              // Keeps the focus on the trigger, where the keyboard handling lives.
              onPointerDown={(event) => event.preventDefault()}
              onPointerEnter={() => setActive(index)}
              onClick={(event) => {
                event.preventDefault()
                choose(index)
              }}
              className="ui-option"
            >
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.hint ? <span className="text-xs text-muted">{option.hint}</span> : null}
              <span aria-hidden="true" className="w-4 text-right">{index === selectedIndex ? "✓" : ""}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  )
}
