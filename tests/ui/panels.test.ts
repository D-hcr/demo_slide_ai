/**
 * The resizable editor columns: the real store and drag handlers against a fake
 * window, and the pure layout rules.
 */
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CANVAS_MIN, COLLAPSED_WIDTH, COLUMN_IDS, EMPTY_PREFERENCE, HANDLE_WIDTH, panelStorageKey, PANELS, resolvePanelLayout, isSidebarShortcut, type PanelId, type PanelLayout } from "../../lib/ui/panelLayout"

const values = new Map<string, string>()
const storage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => void values.set(key, value),
  removeItem: (key: string) => void values.delete(key),
}
const screen = { innerWidth: 1680, localStorage: storage, addEventListener() {}, removeEventListener() {} }

/** A fresh copy of the store, as after a page reload; storage stays. */
async function load(container = 1430) {
  vi.resetModules()
  const store = await import("../../components/editor/panelStore")
  const { startPanelDrag } = await import("../../components/editor/PanelHandle")
  store.setPanelContainer(container)
  return { ...store, startPanelDrag }
}

type Store = Awaited<ReturnType<typeof load>>

function drag(store: Store, id: PanelId, by: number, user = "ayse") {
  const target = new EventTarget()
  store.startPanelDrag(user, id, 500, target as unknown as Window)
  const pointer = (type: string) => Object.assign(new Event(type), { clientX: 500 + by })
  target.dispatchEvent(pointer("pointermove"))
  const during = store.panelLayout(user)
  target.dispatchEvent(pointer("pointerup"))
  // Released: further movement changes nothing.
  target.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 0 }))
  return during
}

const canvasWidth = (layout: PanelLayout, container: number) => container - COLUMN_IDS
  .reduce((sum, id) => sum + (layout.panels[id].open ? layout.panels[id].width + HANDLE_WIDTH : COLLAPSED_WIDTH[id]), 0)
const widths = (layout: PanelLayout) => [layout.panels.chat.width, layout.panels.inspector.width, layout.panels.rail.width]

beforeEach(() => {
  values.clear()
  screen.innerWidth = 1680
  vi.stubGlobal("window", screen)
})
afterEach(() => vi.unstubAllGlobals())

describe("editor columns", () => {
  it("start at 320, 300 and 190 with every panel open", async () => {
    const layout = (await load()).panelLayout("ayse")
    expect(widths(layout)).toEqual([320, 300, 190])
    expect(Object.values(layout.panels).every((panel) => panel.open)).toBe(true)
  })

  it("change width while the divider is dragged, moving only that panel", async () => {
    const store = await load()
    expect(widths(drag(store, "chat", 60))).toEqual([380, 300, 190])
    expect(widths(drag(store, "inspector", -40))).toEqual([380, 260, 190])
    expect(widths(drag(store, "rail", 50))).toEqual([380, 260, 240])
    expect(widths(store.panelLayout("ayse"))).toEqual([380, 260, 240])
  })

  it("keep their widths after a reload, separately for every user", async () => {
    const before = await load()
    drag(before, "chat", 45)
    drag(before, "rail", -20)
    const after = await load()
    expect(widths(after.panelLayout("ayse"))).toEqual([365, 300, 170])
    expect(widths(after.panelLayout("mehmet"))).toEqual([320, 300, 190])
    expect([...values.keys()]).toEqual([panelStorageKey("ayse")])
  })

  it.each(["inspector", "rail", "chat"] as PanelId[])("close and reopen the %s panel, remembering it", async (id) => {
    const store = await load()
    store.setPanelOpen("ayse", id, false)
    expect((await load()).panelLayout("ayse").panels[id].open).toBe(false)
    store.setPanelOpen("ayse", id, true)
    expect((await load()).panelLayout("ayse").panels[id]).toEqual({ open: true, width: PANELS[id].default })
  })

  it("close when dragged well under the minimum and reopen at the old width", async () => {
    const store = await load()
    drag(store, "inspector", 40)
    drag(store, "inspector", -250)
    expect(store.panelLayout("ayse").panels.inspector.open).toBe(false)
    store.setPanelOpen("ayse", "inspector", true)
    expect(store.panelLayout("ayse").panels.inspector).toEqual({ open: true, width: 340 })
    // A little under the minimum only stops there.
    drag(store, "inspector", -120)
    expect(store.panelLayout("ayse").panels.inspector).toEqual({ open: true, width: PANELS.inspector.min })
  })

  it("return to the default on a double click, and all together with the reset button", async () => {
    const store = await load()
    drag(store, "chat", 80)
    drag(store, "rail", 80)
    store.resetPanelWidth("ayse", "chat")
    expect(widths(store.panelLayout("ayse"))).toEqual([320, 300, 270])
    store.setPanelOpen("ayse", "inspector", false)
    store.resetPanelLayout("ayse")
    const layout = (await load()).panelLayout("ayse")
    expect(widths(layout)).toEqual([320, 300, 190])
    expect(Object.values(layout.panels).every((panel) => panel.open)).toBe(true)
    expect(values.size).toBe(0)
  })

  it("never squeeze the canvas under its minimum", async () => {
    const container = 1430
    const store = await load(container)
    for (const id of ["sidebar", "chat", "inspector", "rail"] as PanelId[]) {
      const layout = drag(store, id, 3000)
      expect(canvasWidth(layout, container)).toBeGreaterThanOrEqual(CANVAS_MIN)
      expect(layout.panels[id].width).toBeLessThanOrEqual(PANELS[id].max)
    }
    // A narrower window than the widths were chosen for shrinks them, and closes one if it must.
    for (const narrow of [1150, 1056, 900]) {
      store.setPanelContainer(narrow)
      expect(canvasWidth(store.panelLayout("ayse"), narrow)).toBeGreaterThanOrEqual(CANVAS_MIN)
    }
  })

  it("keep the panel just opened when something has to close", () => {
    const layout = resolvePanelLayout({ preference: { ...EMPTY_PREFERENCE, narrow: { chat: true, inspector: true, rail: true } }, viewport: 1100, container: 876, priority: "inspector" })
    expect(layout.panels.inspector.open).toBe(true)
    expect(canvasWidth(layout, 876)).toBeGreaterThanOrEqual(CANVAS_MIN)
  })

  it("collapse below 1280px and stack on a phone, remembering choices made there separately", async () => {
    const store = await load(1000)
    screen.innerWidth = 1200
    const narrow = store.panelLayout("ayse")
    expect([narrow.resizable, narrow.stacked, narrow.panels.chat.open, narrow.panels.inspector.open, narrow.panels.rail.open]).toEqual([false, false, false, false, true])
    store.setPanelOpen("ayse", "inspector", true)
    // Chosen by hand, it stays open after a reload although the screen would close it.
    expect((await load(1000)).panelLayout("ayse").panels.inspector.open).toBe(true)
    screen.innerWidth = 1680
    expect(store.panelLayout("ayse").panels.inspector.open).toBe(true)
    store.setPanelOpen("ayse", "inspector", false)
    screen.innerWidth = 1200
    expect(store.panelLayout("ayse").panels.inspector.open).toBe(true)
    store.setPanelOpen("ayse", "inspector", false)
    screen.innerWidth = 390
    const phone = store.panelLayout("ayse")
    expect([phone.stacked, phone.panels.chat.open, phone.panels.rail.open]).toEqual([true, false, false])
  })

  it("let the page address decide the inspector without saving it", async () => {
    const store = await load()
    store.requestPanel("inspector", false)
    expect(store.panelLayout("ayse").panels.inspector.open).toBe(false)
    expect(values.size).toBe(0)
    store.setPanelOpen("ayse", "inspector", true)
    expect(store.panelLayout("ayse").panels.inspector.open).toBe(true)
  })

  it("collapse the application menu to a 64px rail and remember it for that user", async () => {
    const store = await load()
    expect(store.panelLayout("ayse").panels.sidebar).toEqual({ open: true, width: 248 })
    store.setPanelOpen("ayse", "sidebar", false)
    expect(COLLAPSED_WIDTH.sidebar).toBe(64)
    const after = await load()
    expect(after.panelLayout("ayse").panels.sidebar.open).toBe(false)
    expect(after.panelLayout("mehmet").panels.sidebar.open).toBe(true)
    after.setPanelOpen("ayse", "sidebar", true)
    expect((await load()).panelLayout("ayse").panels.sidebar).toEqual({ open: true, width: 248 })
    // The same choice holds on a tablet; a phone only has room for the rail.
    screen.innerWidth = 1000
    expect(after.panelLayout("ayse").panels.sidebar.open).toBe(true)
    screen.innerWidth = 390
    expect(after.panelLayout("ayse").panels.sidebar.open).toBe(false)
  })

  it("resize the menu between its limits without touching the other columns", async () => {
    const store = await load()
    drag(store, "sidebar", 50)
    expect((await load()).panelLayout("ayse").panels.sidebar.width).toBe(298)
    const narrow = await load()
    drag(narrow, "sidebar", -100)
    expect(widths(narrow.panelLayout("ayse"))).toEqual([320, 300, 190])
    expect(narrow.panelLayout("ayse").panels.sidebar.width).toBe(PANELS.sidebar.min)
    drag(narrow, "sidebar", 900)
    expect(narrow.panelLayout("ayse").panels.sidebar.width).toBe(PANELS.sidebar.max)
    narrow.resetPanelWidth("ayse", "sidebar")
    expect(narrow.panelLayout("ayse").panels.sidebar.width).toBe(248)
    drag(narrow, "sidebar", -200)
    expect(narrow.panelLayout("ayse").panels.sidebar.open).toBe(false)
  })

  it("let the menu take only the room the canvas can spare", async () => {
    const container = 1280
    const store = await load(container)
    drag(store, "sidebar", 3000)
    const layout = store.panelLayout("ayse")
    // 1280 leaves 52px beside the three columns and a 400px canvas.
    expect(layout.panels.sidebar.width).toBeLessThanOrEqual(300)
    expect(layout.panels.sidebar.width).toBeLessThanOrEqual(PANELS.sidebar.max)
    expect(canvasWidth(layout, container)).toBeGreaterThanOrEqual(CANVAS_MIN)
  })

  it("toggle the menu with Ctrl or ⌘ + B, but not while rich text is written", () => {
    const event = { key: "b", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, target: null }
    expect(isSidebarShortcut(event)).toBe(true)
    expect(isSidebarShortcut({ ...event, ctrlKey: false, metaKey: true, key: "B" })).toBe(true)
    for (const other of [{ ctrlKey: false }, { shiftKey: true }, { altKey: true }, { key: "v" }, { defaultPrevented: true }, { target: { isContentEditable: true } }]) {
      expect(isSidebarShortcut({ ...event, ...other })).toBe(false)
    }
  })

  it("show only icons with their names in the closed menu, the account button last", async () => {
    vi.doMock("next/navigation", () => ({ usePathname: () => "/new", useRouter: () => ({}) }))
    vi.doMock("next-auth/react", () => ({ signOut: () => {} }))
    const { SidebarView } = await import("../../components/sidebar/Sidebar")
    const html = renderToStaticMarkup(createElement(SidebarView, {
      user: { id: "ayse", name: "Ayşe", email: "a@example.test" }, open: false, width: 248, canToggle: true, onToggle() {}, onSearch() {},
    }))
    expect(html).toContain("w-16")
    for (const name of ["Slide AI Studio", "Kenar çubuğunu aç", "Yeni sunum", "Sunum ara", "Sunumlar", "Profil menüsü"]) expect(html).toContain(`aria-label="${name}"`)
    expect(html.match(/role="tooltip"/g)).toHaveLength(5)
    expect(html).toContain("aria-keyshortcuts=\"Control+B Meta+B\"")
    expect(html).not.toContain("type=\"search\"")
    expect(html.indexOf("Profil menüsü")).toBeGreaterThan(html.indexOf("Sunumlar"))
    vi.doUnmock("next/navigation")
    vi.doUnmock("next-auth/react")
  })

  it("draw a divider with a resize cursor that can be reached by keyboard", async () => {
    const { default: PanelHandle } = await import("../../components/editor/PanelHandle")
    const html = renderToStaticMarkup(createElement(PanelHandle, { userId: "ayse", id: "rail", width: 190 }))
    for (const part of ["cursor-col-resize", "role=\"separator\"", "tabindex=\"0\"", "aria-valuenow=\"190\""]) expect(html).toContain(part)
  })
})
