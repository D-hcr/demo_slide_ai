import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vitest"
import { APP_THEME_KEY, appThemeInitScript, parseAppThemePreference, resolveAppTheme } from "../../lib/ui/appTheme"
import {
  INSPECTOR_OPEN_KEY,
  LAST_EXPORT_KEY,
  parseLastExport,
  readInspectorOpen,
  writeInspectorOpen,
  writeLastExport,
} from "../../lib/ui/preferences"

function memory(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

/** Runs the pre-paint script the way the browser would, returning what it set on <html>. */
function boot(storage: { getItem(key: string): string | null }, systemDark: boolean) {
  const attributes: Record<string, string> = {}
  new Function("localStorage", "window", "document", appThemeInitScript)(
    storage,
    { matchMedia: () => ({ matches: systemDark }) },
    { documentElement: { setAttribute: (name: string, value: string) => { attributes[name] = value } } },
  )
  return attributes
}

describe("application theme", () => {
  it("resolves light, dark and system", () => {
    expect(resolveAppTheme("light", true)).toBe("light")
    expect(resolveAppTheme("dark", false)).toBe("dark")
    expect(resolveAppTheme("system", true)).toBe("dark")
    expect(resolveAppTheme("system", false)).toBe("light")
    expect(parseAppThemePreference("neon")).toBe("system")
  })

  it("restores the stored choice before the first paint", () => {
    expect(boot(memory({ [APP_THEME_KEY]: "dark" }), false)).toEqual({ "data-theme": "dark", "data-theme-preference": "dark" })
    expect(boot(memory({ [APP_THEME_KEY]: "light" }), true)["data-theme"]).toBe("light")
    expect(boot(memory(), true)).toEqual({ "data-theme": "dark", "data-theme-preference": "system" })
    const blocked = { getItem: () => { throw new Error("blocked") } }
    expect(boot(blocked, false)["data-theme"]).toBe("light")
  })

  it("is wired into <head> and kept apart from slide themes", async () => {
    const layout = await readFile("app/layout.tsx", "utf8")
    expect(layout).toContain("<ThemeScript />")
    expect(layout).toContain("suppressHydrationWarning")
    for (const file of ["lib/ui/appTheme.ts", "components/theme/useAppTheme.ts", "components/theme/ThemeSwitcher.tsx"]) {
      expect(await readFile(file, "utf8")).not.toContain("slideThemes")
    }
  })
})

describe("browser preferences", () => {
  it("keeps the inspector closed until it is opened, then remembers it", () => {
    const storage = memory()
    expect(readInspectorOpen(storage)).toBe(false)
    writeInspectorOpen(storage, true)
    expect(storage.getItem(INSPECTOR_OPEN_KEY)).toBe("true")
    expect(readInspectorOpen(storage)).toBe(true)
  })

  it("round-trips the last export and ignores broken values", () => {
    const storage = memory()
    const record = { deckId: "d1", title: "Sunum", format: "pdf", at: "2026-12-25T10:00:00.000Z" } as const
    writeLastExport(storage, record)
    expect(parseLastExport(storage.getItem(LAST_EXPORT_KEY))).toEqual(record)
    expect(parseLastExport("not json")).toBeNull()
    expect(parseLastExport(JSON.stringify({ ...record, format: "exe" }))).toBeNull()
    expect(parseLastExport(null)).toBeNull()
  })
})
