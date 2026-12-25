"use client"

import { appThemeInitScript } from "@/lib/ui/appTheme"

/** Executable on the server render only; inert if React ever re-creates it on the client. */
export default function ThemeScript() {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: appThemeInitScript }}
    />
  )
}
