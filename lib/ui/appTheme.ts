/**
 * Appearance of the application chrome (sidebar, home, chat, toolbar, inspector, forms).
 * Deliberately separate from slide themes, which only style the canvas and the exports.
 */
export const APP_THEME_KEY = "slide-ai:app-theme"
export const APP_THEME_PREFERENCES = ["light", "dark", "system"] as const

export type AppThemePreference = (typeof APP_THEME_PREFERENCES)[number]
export type AppTheme = "light" | "dark"

export function parseAppThemePreference(value: unknown): AppThemePreference {
  return APP_THEME_PREFERENCES.find((item) => item === value) ?? "system"
}

export function resolveAppTheme(preference: AppThemePreference, systemPrefersDark: boolean): AppTheme {
  if (preference === "system") return systemPrefersDark ? "dark" : "light"
  return preference
}

/** Runs in <head> before the first paint, so a stored dark theme never flashes light. */
export const appThemeInitScript = `(function(){var p="system";try{var s=localStorage.getItem(${JSON.stringify(APP_THEME_KEY)});if(s==="light"||s==="dark"||s==="system")p=s}catch(e){}var d=p==="dark";if(p==="system"){try{d=window.matchMedia("(prefers-color-scheme: dark)").matches}catch(e){}}var r=document.documentElement;r.setAttribute("data-theme",d?"dark":"light");r.setAttribute("data-theme-preference",p)})()`
