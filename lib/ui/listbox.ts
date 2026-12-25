/** Keyboard and placement rules shared by the app's own dropdowns and menus. */

/** The option a key moves to, or null when the key does not navigate. */
export function nextIndex(key: string, current: number, count: number) {
  if (!count) return null
  if (key === "ArrowDown") return current < 0 ? 0 : (current + 1) % count
  if (key === "ArrowUp") return current < 0 ? count - 1 : (current - 1 + count) % count
  if (key === "Home") return 0
  if (key === "End") return count - 1
  return null
}

/** The next option whose label starts with what was typed. */
export function typeAhead(labels: string[], typed: string, current: number) {
  const needle = typed.toLocaleLowerCase("tr-TR")
  // A single repeated letter steps through the matches; a longer word may stay put.
  const offset = needle.length === 1 ? 1 : 0
  for (let step = 0; step < labels.length; step += 1) {
    const index = (Math.max(0, current) + step + offset) % labels.length
    if (labels[index].toLocaleLowerCase("tr-TR").startsWith(needle)) return index
  }
  return null
}

type Rect = { top: number; bottom: number; left: number; width: number }

/** Keeps a popup inside the window, opening upwards when there is more room there. */
export function placePopup(
  anchor: Rect,
  viewport: { width: number; height: number },
  popup: { height: number; width?: number },
) {
  const gap = 4
  const edge = 8
  const width = Math.min(Math.max(anchor.width, popup.width ?? 0), viewport.width - edge * 2)
  const left = Math.max(edge, Math.min(anchor.left, viewport.width - width - edge))
  const below = viewport.height - anchor.bottom - gap - edge
  const above = anchor.top - gap - edge
  const up = below < popup.height && above > below
  const maxHeight = Math.max(80, Math.min(popup.height, up ? above : below))
  return {
    left,
    width,
    maxHeight,
    ...(up ? { bottom: viewport.height - anchor.top + gap } : { top: anchor.bottom + gap }),
  }
}
