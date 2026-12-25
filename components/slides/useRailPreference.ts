"use client"

import { useCallback, useState, useSyncExternalStore } from "react"

const NARROW = "(max-width: 1099px)"

function subscribe(listener: () => void) {
  const query = window.matchMedia(NARROW)
  query.addEventListener("change", listener)
  return () => query.removeEventListener("change", listener)
}

/** The thumbnail rail is open unless the screen is small or the user closes it. */
export function useRailPreference() {
  const narrow = useSyncExternalStore(subscribe, () => window.matchMedia(NARROW).matches, () => false)
  const [choice, setChoice] = useState<boolean | null>(null)
  const open = choice ?? !narrow
  const toggle = useCallback(() => setChoice(!open), [open])
  return { open, toggle }
}
