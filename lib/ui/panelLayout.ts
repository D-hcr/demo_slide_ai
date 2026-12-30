/** How wide the editor columns are. Pure rules, so they can be tested without a browser. */

/** The columns inside the editor; they share the width beside the canvas. */
export type ColumnId = "chat" | "inspector" | "rail"
export type PanelId = "sidebar" | ColumnId

export const COLUMN_IDS: ColumnId[] = ["chat", "inspector", "rail"]
export const PANEL_IDS: PanelId[] = ["sidebar", ...COLUMN_IDS]

export const PANELS: Record<PanelId, { label: string; default: number; min: number; max: number }> = {
  // Closed, the application menu is a 64px icon rail.
  sidebar: { label: "Kenar çubuğu", default: 248, min: 200, max: 360 },
  chat: { label: "Sohbet", default: 320, min: 260, max: 520 },
  inspector: { label: "Inspector", default: 300, min: 240, max: 480 },
  rail: { label: "Slaytlar", default: 190, min: 150, max: 320 },
}

/** The canvas is never squeezed below this by the columns beside it. */
export const CANVAS_MIN = 400
export const HANDLE_WIDTH = 6
/** The strip a closed panel leaves behind, with the button that opens it again. */
export const COLLAPSED_WIDTH: Record<PanelId, number> = { sidebar: 64, chat: 48, inspector: 36, rail: 36 }
/** Dragged this far under its minimum, a panel closes. */
const COLLAPSE_MARGIN = 60
/** Below this the columns cannot be resized and start closed. */
export const RESIZABLE_FROM = 1280
/** Below this they are stacked on top of each other. */
export const STACKED_BELOW = 768

export type PanelPreference = {
  widths: Partial<Record<PanelId, number>>
  open: Partial<Record<PanelId, boolean>>
  /** Columns opened or closed by hand on a narrow screen; they outrank the automatic choice there. */
  narrow: Partial<Record<PanelId, boolean>>
}

export const EMPTY_PREFERENCE: PanelPreference = { widths: {}, open: {}, narrow: {} }

export type PanelLayout = {
  panels: Record<PanelId, { open: boolean; width: number }>
  resizable: boolean
  stacked: boolean
}

/** One entry per signed-in user, so people sharing a browser keep their own layout. */
export const panelStorageKey = (userId: string) => `slide-ai:panels:${userId || "anonymous"}`

const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value))

export function parsePanelPreference(raw: string | null): PanelPreference {
  const preference: PanelPreference = { widths: {}, open: {}, narrow: {} }
  if (!raw) return preference
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof PanelPreference, Record<string, unknown>>>
    for (const id of PANEL_IDS) {
      const width = value.widths?.[id]
      if (typeof width === "number" && Number.isFinite(width)) preference.widths[id] = clamp(Math.round(width), PANELS[id].min, PANELS[id].max)
      for (const key of ["open", "narrow"] as const) {
        const open = value[key]?.[id]
        if (typeof open === "boolean") preference[key][id] = open
      }
    }
  } catch {
    // An unreadable entry is the same as none.
  }
  return preference
}

function defaultOpen(id: ColumnId, viewport: number) {
  if (viewport >= RESIZABLE_FROM) return id !== "inspector" || viewport >= 1440
  return id === "rail" && viewport >= 1100
}

const columnWidth = (id: ColumnId, panel: { open: boolean; width: number }) =>
  panel.open ? panel.width + HANDLE_WIDTH : COLLAPSED_WIDTH[id]

/**
 * What is on screen. A choice made by hand outranks the automatic one, separately
 * for wide and narrow screens. When the canvas would become too small the columns
 * give up width first and close only if that is not enough.
 */
export function resolvePanelLayout(input: {
  preference: PanelPreference
  /** What the page address asked for; it wins until the user toggles that panel. */
  requested?: Partial<Record<PanelId, boolean>>
  viewport: number
  /** Width the editor has, without the application menu; 0 until measured. */
  container: number
  /** The panel the user touched last is the last one to close. */
  priority?: PanelId
}): PanelLayout {
  const resizable = input.viewport >= RESIZABLE_FROM
  const stacked = input.viewport < STACKED_BELOW
  const chosen = resizable ? input.preference.open : input.preference.narrow
  const panels = Object.fromEntries(COLUMN_IDS.map((id) => [id, {
    open: input.requested?.[id] ?? chosen[id] ?? defaultOpen(id, input.viewport),
    width: (resizable ? input.preference.widths[id] : undefined) ?? PANELS[id].default,
  }])) as PanelLayout["panels"]
  // A phone has no room for the menu; it is the icon rail there.
  panels.sidebar = {
    open: !stacked && (input.preference.open.sidebar ?? true),
    width: input.preference.widths.sidebar ?? PANELS.sidebar.default,
  }

  if (stacked || !input.container) return { panels, resizable, stacked }

  const excess = () => COLUMN_IDS.reduce((sum, id) => sum + columnWidth(id, panels[id]), CANVAS_MIN) - input.container
  const open = COLUMN_IDS.filter((id) => panels[id].open)
  const slack = open.reduce((sum, id) => sum + panels[id].width - PANELS[id].min, 0)
  const over = excess()
  if (over > 0 && slack > 0) {
    const share = Math.min(1, over / slack)
    for (const id of open) panels[id].width = Math.max(PANELS[id].min, panels[id].width - Math.ceil((panels[id].width - PANELS[id].min) * share))
  }
  for (const id of ["rail", "inspector", "chat"] as ColumnId[]) {
    if (excess() <= 0) break
    if (id !== input.priority) panels[id].open = false
  }
  return { panels, resizable, stacked }
}

/** What a drag asks for, kept inside the panel's limits and the canvas minimum. */
export function resizeRequest(layout: PanelLayout, id: PanelId, requested: number, container: number): { open: false } | { open: true; width: number } {
  const { min, max } = PANELS[id]
  if (requested < min - COLLAPSE_MARGIN) return { open: false }
  const columns = (without?: PanelId) => COLUMN_IDS.filter((other) => other !== without)
    .reduce((sum, other) => sum + columnWidth(other, layout.panels[other]), 0)
  // The menu takes its width from the whole editor, so it may only use what is spare there.
  const room = !container ? max
    : id === "sidebar" ? layout.panels.sidebar.width + Math.max(0, container - CANVAS_MIN - columns())
      : container - CANVAS_MIN - HANDLE_WIDTH - columns(id)
  return { open: true, width: Math.round(clamp(requested, min, Math.max(min, Math.min(max, room)))) }
}

/** Ctrl+B, or ⌘B on a Mac, unless rich text is being written. */
export function isSidebarShortcut(event: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  defaultPrevented: boolean
  target: unknown
}) {
  return !event.defaultPrevented && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
    && event.key.toLowerCase() === "b"
    && !(event.target as { isContentEditable?: boolean } | null)?.isContentEditable
}
