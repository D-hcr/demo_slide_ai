"use client"

import { useCallback, useEffect, useLayoutEffect, useSyncExternalStore } from "react"
import {
  APP_THEME_KEY,
  parseAppThemePreference,
  resolveAppTheme,
  type AppThemePreference,
} from "@/lib/ui/appTheme"

const CHANGE_EVENT = "slide-ai:app-theme-change"
const DARK_QUERY = "(prefers-color-scheme: dark)"

// Kept in memory as well, so switching still works when storage is blocked.
let sessionPreference: AppThemePreference | null = null

function readPreference(): AppThemePreference {
  if (sessionPreference) return sessionPreference
  try {
    return parseAppThemePreference(localStorage.getItem(APP_THEME_KEY))
  } catch {
    return "system"
  }
}

function apply(preference: AppThemePreference) {
  const root = document.documentElement
  root.setAttribute("data-theme", resolveAppTheme(preference, window.matchMedia(DARK_QUERY).matches))
  root.setAttribute("data-theme-preference", preference)
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== APP_THEME_KEY) return
    sessionPreference = null
    listener()
  }
  window.addEventListener(CHANGE_EVENT, listener)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener)
    window.removeEventListener("storage", onStorage)
  }
}

export function useAppTheme() {
  const preference = useSyncExternalStore<AppThemePreference>(subscribe, readPreference, () => "system")

  // Also restores the attribute if React drops it while remounting in development.
  useLayoutEffect(() => {
    apply(readPreference())
  }, [preference])

  useEffect(() => {
    const media = window.matchMedia(DARK_QUERY)
    const follow = () => apply(readPreference())
    media.addEventListener("change", follow)
    return () => media.removeEventListener("change", follow)
  }, [])

  const setPreference = useCallback((next: AppThemePreference) => {
    sessionPreference = next
    try {
      localStorage.setItem(APP_THEME_KEY, next)
    } catch {
      // The choice still applies to this tab.
    }
    apply(next)
    window.dispatchEvent(new Event(CHANGE_EVENT))
  }, [])

  return { preference, setPreference }
}
