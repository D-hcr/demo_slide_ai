import { access, readFile } from "node:fs/promises"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { editorPath, isActiveDestination, NEW_PRESENTATION_HREF, PROFILE_MENU_LINKS } from "../../components/sidebar/navigation"

let pathname = "/"
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }))

const { default: Sidebar } = await import("../../components/sidebar/Sidebar")
const { default: ProfileMenu } = await import("../../components/sidebar/ProfileMenu")
const { PresentationsProvider } = await import("../../components/layout/presentations-context")

const pageFor = (href: string) => `app/(protected)${href === "/" ? "" : href}/page.tsx`

describe("application navigation", () => {
  it.each([...PROFILE_MENU_LINKS.map((item) => item.href), NEW_PRESENTATION_HREF])("serves %s as its own page", async (href) => {
    await expect(access(pageFor(href))).resolves.toBeUndefined()
  })

  it.each(["/about", "/profile", "/settings", "/", "/presentations", "/new"])("does not render the editor canvas on %s", async (href) => {
    const source = await readFile(pageFor(href), "utf8")
    expect(source).not.toMatch(/SlideWorkspace|SlideCanvas|EditorClient/)
  })

  it("marks only the current destination", () => {
    expect(isActiveDestination("/", "/")).toBe(true)
    expect(isActiveDestination("/", "/about")).toBe(false)
    expect(isActiveDestination("/presentations", "/editor/abc")).toBe(true)
    expect(isActiveDestination("/settings", "/settings")).toBe(true)
    expect(editorPath("a b")).toBe("/editor/a%20b")
  })

  const presentations = [
    { id: "older", title: "Eski sunum", updatedAt: "2026-01-01T00:00:00.000Z", themeColor: "#b4481f", themeLabel: "Editorial" },
    { id: "newer", title: "Yeni tarihli sunum", updatedAt: "2026-06-01T00:00:00.000Z", themeColor: "#2563eb", themeLabel: "Modern" },
  ]
  const renderSidebar = () => renderToStaticMarkup(createElement(
    PresentationsProvider,
    { value: { presentations, refreshPresentations: async () => {}, activeDeckRef: { current: null } } },
    createElement(Sidebar, { user: { id: "u1", name: "Test Kişi", email: "t@example.com" } }),
  ))

  it("shows only the logo, new action, searchable history newest first and the account button", () => {
    pathname = "/settings"
    const html = renderSidebar()
    for (const label of ["Slide AI Studio", "Yeni sunum", "Sunum ara", "Test Kişi"]) expect(html).toContain(label)
    // Destinations moved into the account menu.
    for (const label of ["Ana ekran", ">Sunumlar<", "Ayarlar", ">About<", ">Profil<"]) expect(html).not.toContain(label)
    expect(html).not.toContain("<nav")
    for (const href of ["/presentations", "/settings", "/about", "/profile"]) expect(html).not.toContain(`href="${href}"`)
    expect(html).toContain("md:w-[248px]")
    expect(html.indexOf("Yeni tarihli sunum")).toBeLessThan(html.indexOf("Eski sunum"))
    expect(html).toContain("background:#b4481f")
    for (const action of ["Aç", "Yeniden adlandır: Eski sunum", "Çoğalt: Eski sunum", "Sil: Eski sunum"]) expect(html).toContain(action)
    expect(html).toMatch(/aria-haspopup="menu" aria-expanded="false"/)
    expect(html).not.toContain('role="menu"')
  })

  it("highlights the open presentation in the history", () => {
    pathname = "/editor/older"
    const html = renderSidebar()
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-current="page"[^>]*href="\/editor\/older"|href="\/editor\/older"[^>]*aria-current="page"/)
  })

  it("offers name, e-mail, plan, every destination, the app theme and sign out in the menu", () => {
    pathname = "/about"
    const html = renderToStaticMarkup(createElement(ProfileMenu, {
      user: { id: "u1", name: "Test Kişi", email: "t@example.com" },
      defaultOpen: true,
    }))
    expect(html).toContain('role="menu"')
    for (const text of ["Test Kişi", "t@example.com", "Plan:", "Açık", "Koyu", "Sistem", "Çıkış"]) expect(html).toContain(text)
    for (const { href, label } of PROFILE_MENU_LINKS) {
      expect(html).toContain(`href="${href}"`)
      expect(html).toContain(label)
    }
    expect(html.match(/role="menuitemradio"/g)).toHaveLength(3)
  })

  it("closes the menu on an outside click and on Escape", async () => {
    const source = await readFile("components/sidebar/ProfileMenu.tsx", "utf8")
    expect(source).toContain('addEventListener("pointerdown", onPointerDown)')
    expect(source).toContain('event.key === "Escape"')
  })

  it("redirects the old editor link to the editor route", async () => {
    const home = await readFile(pageFor("/"), "utf8")
    expect(home).toContain("redirect(editorPath(doc))")
  })
})
