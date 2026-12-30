"use client"

/**
 * The editor columns, shared by every part of the editor and kept in this browser
 * under the signed-in user. The slide workspace is rebuilt after chat commands,
 * so the widths cannot live in it.
 */
import { useMemo, useSyncExternalStore } from "react"
import {
  COLUMN_IDS,
  EMPTY_PREFERENCE,
  PANELS,
  panelStorageKey,
  parsePanelPreference,
  RESIZABLE_FROM,
  resizeRequest,
  resolvePanelLayout,
  type PanelId,
  type PanelPreference,
} from "@/lib/ui/panelLayout"

const listeners = new Set<() => void>()
let revision = 0
let container = 0
let priority: PanelId | undefined
let requested: Partial<Record<PanelId, boolean>> = {}
/** Widths while a handle is being dragged; written to storage when it is let go. */
let draft: { userId: string; preference: PanelPreference } | null = null

function changed() {
  revision += 1
  for (const listener of listeners) listener()
}

function stored(userId: string): PanelPreference {
  try {
    return parsePanelPreference(window.localStorage.getItem(panelStorageKey(userId)))
  } catch {
    return EMPTY_PREFERENCE
  }
}

const preferenceOf = (userId: string) => draft?.userId === userId ? draft.preference : stored(userId)

function save(userId: string, preference: PanelPreference) {
  try {
    window.localStorage.setItem(panelStorageKey(userId), JSON.stringify(preference))
  } catch {
    // Blocked storage only means the layout is not remembered.
  }
}

export function panelLayout(userId: string, viewport = window.innerWidth) {
  return resolvePanelLayout({ preference: preferenceOf(userId), requested, viewport, container, priority })
}

/** For this visit only; the stored choice stays as it is. */
export function requestPanel(id: PanelId, open: boolean | undefined) {
  if (requested[id] === open) return
  requested = { ...requested, [id]: open }
  if (open) priority = id
  changed()
}

export function setPanelContainer(width: number) {
  if (width === container) return
  container = width
  changed()
}

export function setPanelOpen(userId: string, id: PanelId, open: boolean) {
  requested = { ...requested, [id]: undefined }
  priority = open ? id : priority === id ? undefined : priority
  // The application menu has one choice; the editor columns one for wide and one for narrow screens.
  const key = id === "sidebar" || window.innerWidth >= RESIZABLE_FROM ? "open" : "narrow"
  const preference = preferenceOf(userId)
  const next = { ...preference, [key]: { ...preference[key], [id]: open } }
  if (draft?.userId === userId) draft = { userId, preference: next }
  else save(userId, next)
  changed()
}

/** Keeps what is on screen as it is, so only the dragged panel moves. */
export function beginPanelResize(userId: string, id: PanelId) {
  priority = id
  const { panels } = panelLayout(userId)
  const preference = preferenceOf(userId)
  const frozen = id === "sidebar" ? [id] : COLUMN_IDS.filter((column) => panels[column].open)
  draft = {
    userId,
    preference: {
      ...preference,
      widths: { ...preference.widths, ...Object.fromEntries(frozen.map((panel) => [panel, panels[panel].width])) },
    },
  }
  return panels[id].width
}

export function resizePanel(userId: string, id: PanelId, requested: number) {
  if (draft?.userId !== userId) beginPanelResize(userId, id)
  const preference = draft!.preference
  const layout = panelLayout(userId)
  const result = resizeRequest(layout, id, requested, container)
  draft = {
    userId,
    preference: result.open
      ? { ...preference, open: { ...preference.open, [id]: true }, widths: { ...preference.widths, [id]: result.width } }
      : { ...preference, open: { ...preference.open, [id]: false } },
  }
  changed()
}

export function endPanelResize() {
  if (!draft) return
  save(draft.userId, draft.preference)
  draft = null
  changed()
}

/** Back to the default width, for one panel. */
export function resetPanelWidth(userId: string, id: PanelId) {
  draft = null
  const preference = stored(userId)
  save(userId, { ...preference, widths: { ...preference.widths, [id]: PANELS[id].default } })
  changed()
}

export function resetPanelLayout(userId: string) {
  draft = null
  requested = {}
  priority = undefined
  try {
    window.localStorage.removeItem(panelStorageKey(userId))
  } catch {
    // Nothing was stored then.
  }
  changed()
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key?.startsWith("slide-ai:panels:")) changed()
  }
  listeners.add(listener)
  window.addEventListener("resize", listener)
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("resize", listener)
    window.removeEventListener("storage", onStorage)
  }
}

export function usePanelLayout(userId: string) {
  const key = useSyncExternalStore(subscribe, () => `${window.innerWidth}:${revision}`, () => "")
  return useMemo(
    // The server cannot know the screen; it draws the defaults of a wide one.
    () => key ? panelLayout(userId, Number(key.split(":")[0])) : resolvePanelLayout({ preference: EMPTY_PREFERENCE, viewport: 1440, container: 0 }),
    [key, userId],
  )
}
