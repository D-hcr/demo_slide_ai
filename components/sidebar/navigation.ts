export const NEW_PRESENTATION_HREF = "/new"
export const PROFILE_HREF = "/profile"

/** The destinations offered by the account menu at the bottom of the sidebar. */
export const PROFILE_MENU_LINKS = [
  { href: "/", label: "Ana ekran", icon: "⌂" },
  { href: "/presentations", label: "Sunumlar", icon: "▤" },
  { href: PROFILE_HREF, label: "Profil", icon: "☺" },
  { href: "/settings", label: "Ayarlar", icon: "⚙" },
  { href: "/about", label: "About", icon: "ⓘ" },
] as const

/** An open presentation belongs to "Sunumlar"; home only matches itself. */
export function isActiveDestination(href: string, pathname: string) {
  if (href === "/") return pathname === "/"
  if (href === "/presentations" && pathname.startsWith("/editor/")) return true
  return pathname === href || pathname.startsWith(`${href}/`)
}

export function editorPath(id: string) {
  return `/editor/${encodeURIComponent(id)}`
}
