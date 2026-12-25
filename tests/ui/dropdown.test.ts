import { readdir, readFile } from "node:fs/promises"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import Select from "../../components/ui/Select"
import { nextIndex, placePopup, typeAhead } from "../../lib/ui/listbox"
import { updatedLabel, visiblePresentations } from "../../lib/ui/presentationList"

async function sources(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const nested = await Promise.all(entries.map((entry) => entry.isDirectory()
    ? sources(`${directory}/${entry.name}`)
    : Promise.resolve([`${directory}/${entry.name}`])))
  return nested.flat().filter((file) => file.endsWith(".tsx"))
}

describe("app dropdowns", () => {
  it("shows the chosen option without a native select", () => {
    const html = renderToStaticMarkup(createElement(Select, {
      "aria-label": "Ton",
      value: "b",
      options: [{ value: "a", label: "Kurumsal" }, { value: "b", label: "Samimi" }],
      onChange: () => {},
    }))
    expect(html).toContain('role="combobox"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain("Samimi")
    expect(html).not.toContain("<select")
  })

  it("moves with the arrow keys, wraps and finds by typing", () => {
    expect(nextIndex("ArrowDown", 2, 3)).toBe(0)
    expect(nextIndex("ArrowUp", 0, 3)).toBe(2)
    expect(nextIndex("End", 0, 3)).toBe(2)
    expect(nextIndex("a", 0, 3)).toBeNull()
    expect(typeAhead(["Modern", "Minimal", "Dark"], "m", 0)).toBe(1)
    expect(typeAhead(["Modern", "Minimal", "Dark"], "da", 0)).toBe(2)
  })

  it("opens upwards near the bottom and stays inside the window", () => {
    const viewport = { width: 1280, height: 720 }
    const low = placePopup({ top: 660, bottom: 700, left: 1200, width: 200 }, viewport, { height: 320 })
    expect(low).toMatchObject({ bottom: 64 })
    expect(low.left + low.width).toBeLessThanOrEqual(1272)
    const high = placePopup({ top: 100, bottom: 140, left: 20, width: 200 }, viewport, { height: 320 })
    expect(high).toMatchObject({ top: 144, maxHeight: 320 })
  })

  it("leaves no native dropdown or datalist in the screens in use", async () => {
    // documents/CreateDocumentForm belongs to the retired /generate screen.
    const files = (await Promise.all(["app", "components"].map(sources))).flat()
      .filter((file) => !file.startsWith("components/documents/"))
    for (const file of files) expect(await readFile(file, "utf8"), file).not.toMatch(/<select\b|<datalist\b/)
  })

  it("draws popups from the app theme tokens in both themes", async () => {
    const css = await readFile("app/globals.css", "utf8")
    const rule = (selector: string) => css.slice(css.indexOf(`  ${selector} {`), css.indexOf("}", css.indexOf(`  ${selector} {`)))
    expect(rule(".ui-popup")).toContain("var(--app-elevated)")
    expect(rule(".ui-popup")).toContain("position: fixed")
    expect(rule(".ui-select")).toContain("var(--app-surface)")
    expect(rule('.ui-option[aria-selected="true"]')).toContain("var(--app-accent-soft)")
    expect(rule(".ui-option[data-active]")).toContain("var(--app-focus)")
  })
})

describe("presentation history", () => {
  const items = [
    { title: "Güneş Sistemi", updatedAt: "2026-01-01T10:00:00.000Z" },
    { title: "Pazarlama İletişimi", updatedAt: "2026-03-01T10:00:00.000Z" },
  ]

  it("orders by last update and filters instantly, Turkish letters included", () => {
    expect(visiblePresentations(items, "").map((item) => item.title)).toEqual(["Pazarlama İletişimi", "Güneş Sistemi"])
    expect(visiblePresentations(items, "iletişim").map((item) => item.title)).toEqual(["Pazarlama İletişimi"])
    expect(visiblePresentations(items, "yok")).toEqual([])
  })

  it("labels the update time", () => {
    const now = Date.parse("2026-03-01T12:00:00.000Z")
    expect(updatedLabel("2026-03-01T11:59:40.000Z", now)).toBe("az önce")
    expect(updatedLabel("2026-03-01T11:30:00.000Z", now)).toBe("30 dk önce")
    expect(updatedLabel("2026-03-01T10:00:00.000Z", now)).toBe("2 sa önce")
    expect(updatedLabel("2026-02-28T10:00:00.000Z", now)).toBe("dün")
  })
})
