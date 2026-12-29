import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vitest"

const css = await readFile("app/globals.css", "utf8")

function block(selector: string) {
  const start = css.indexOf(`${selector} {`)
  expect(start, `missing ${selector}`).toBeGreaterThanOrEqual(0)
  return css.slice(start, css.indexOf("}", start))
}

function tokens(selector: string) {
  return Object.fromEntries([...block(selector).matchAll(/--app-([a-z0-9-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2]]))
}

function contrast(left: string, right: string) {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const [high, low] = [luminance(left), luminance(right)].sort((a, b) => b - a)
  return (high + 0.05) / (low + 0.05)
}

const REQUIRED = [
  "bg", "sidebar", "surface", "elevated", "ink", "ink-2", "muted", "line",
  "accent", "accent-hover", "danger", "success", "focus", "shadow",
]

describe("app shell", () => {
  it("fills exactly the dynamic viewport and leaves scrolling to panels", () => {
    const shell = block(".app-shell")
    expect(shell).toContain("min-height: 100dvh")
    expect(shell).toContain("height: 100dvh")
    expect(shell).toContain("overflow: hidden")
    const main = block(".app-main")
    expect(main).toContain("min-height: 0")
    expect(main).toContain("height: 100%")
    expect(css).toContain("html:has(.app-shell)")
  })

  it("has no black strip: document and shell share one background token", async () => {
    // The old body colour switched to #0a0a0a with the OS theme while the app stayed light.
    expect(css).not.toContain("prefers-color-scheme")
    expect(css).not.toContain("#0a0a0a")
    expect(css).toMatch(/html,\s*body \{\s*min-height: 100%;\s*background: var\(--app-bg\);/)
    expect(css).toMatch(/body \{\s*margin: 0;/)
    expect(block(".app-shell")).toContain("background: var(--app-bg)")
    for (const file of ["components/layout/ProtectedChrome.tsx", "components/sidebar/Sidebar.tsx"]) {
      const source = await readFile(file, "utf8")
      expect(source).not.toMatch(/h-screen|100vh/)
    }
  })

  it.each([":root", ':root[data-theme="dark"]'])("defines every token with readable contrast in %s", (selector) => {
    const theme = tokens(selector)
    for (const name of REQUIRED) expect(theme[name], name).toBeTruthy()
    for (const background of [theme.bg, theme.sidebar, theme.surface]) {
      for (const text of [theme.ink, theme["ink-2"], theme.muted]) {
        expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5)
      }
    }
    expect(contrast(theme["on-accent"], theme.accent)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(theme["accent-ink"], theme["accent-soft"])).toBeGreaterThanOrEqual(4.5)
  })

  it.each([
    "components/sidebar/Sidebar.tsx",
    "components/sidebar/PresentationList.tsx",
    "components/layout/ProtectedChrome.tsx",
    "components/home/QuickCreate.tsx",
    "components/home/PresentationThread.tsx",
    "components/layout/ModeSwitch.tsx",
    "components/chat/FileRow.tsx",
    "components/settings/SettingsScreen.tsx",
    "components/chat/ChatWorkspace.tsx",
    "components/chat/ChatInput.tsx",
    "components/chat/ChatMessage.tsx",
    "components/slides/SlideWorkspace.tsx",
    "components/slides/SlideToolbar.tsx",
    "components/slides/SlideList.tsx",
    "components/slides/ActiveSlideEditor.tsx",
    "components/about/AboutContent.tsx",
  ])("styles %s with app tokens only", async (file) => {
    const source = await readFile(file, "utf8")
    expect(source).not.toMatch(/\b(?:bg|text|border|ring)-(?:slate|zinc|gray|neutral)-\d|\bbg-white\b|\btext-black\b/)
  })
})
