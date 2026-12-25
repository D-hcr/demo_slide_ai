"use client"

import { useCallback, useSyncExternalStore } from "react"
import { INSPECTOR_OPEN_KEY, readInspectorChoice, writeInspectorOpen } from "@/lib/ui/preferences"

const CHANGE_EVENT = "slide-ai:inspector-change"
/** Below this the columns do not fit beside a usable slide. */
const NARROW = 1280
/** From here on a new user sees the inspector column straight away. */
const ROOMY = 1440

let sessionValue: boolean | null = null
let narrowValue = false

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== INSPECTOR_OPEN_KEY) return
    sessionValue = null
    listener()
  }
  window.addEventListener(CHANGE_EVENT, listener)
  window.addEventListener("storage", onStorage)
  window.addEventListener("resize", listener)
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener)
    window.removeEventListener("storage", onStorage)
    window.removeEventListener("resize", listener)
  }
}

function read() {
  if (window.innerWidth < NARROW) return narrowValue
  return sessionValue ?? readInspectorChoice(window.localStorage) ?? window.innerWidth >= ROOMY
}

/**
 * On wide screens the last choice is remembered in this browser; on narrow ones
 * the column starts closed and opening it is only for this visit.
 */
export function useInspectorPreference() {
  const open = useSyncExternalStore(subscribe, read, () => false)
  const setOpen = useCallback((next: boolean) => {
    if (window.innerWidth < NARROW) {
      narrowValue = next
    } else {
      sessionValue = next
      writeInspectorOpen(window.localStorage, next)
    }
    window.dispatchEvent(new Event(CHANGE_EVENT))
  }, [])
  return { open, setOpen }
}
