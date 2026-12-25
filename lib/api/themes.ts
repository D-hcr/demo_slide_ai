/** Client for the user's own slide themes. */
import { readApiError } from "@/lib/api/clientError"
import type { CustomTheme, CustomThemeInput } from "@/types/slide"

async function send<T>(url: string, init: RequestInit, fallback: string, fetcher: typeof fetch): Promise<T> {
  const response = await fetcher(url, init)
  if (!response.ok) throw new Error(await readApiError(response, fallback))
  return await response.json() as T
}

const json = (method: string, theme: CustomThemeInput): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ theme }),
})

export function listThemes(fetcher: typeof fetch = fetch) {
  return send<{ themes: CustomTheme[] }>("/api/themes", { cache: "no-store" }, "Temalar yüklenemedi.", fetcher)
}

export function createTheme(theme: CustomThemeInput, fetcher: typeof fetch = fetch) {
  return send<{ theme: CustomTheme; themes: CustomTheme[] }>("/api/themes", json("POST", theme), "Tema kaydedilemedi.", fetcher)
}

export function updateTheme(id: string, theme: CustomThemeInput, fetcher: typeof fetch = fetch) {
  return send<{ theme: CustomTheme; themes: CustomTheme[] }>(`/api/themes/${id}`, json("PUT", theme), "Tema kaydedilemedi.", fetcher)
}

export function deleteTheme(id: string, fetcher: typeof fetch = fetch) {
  return send<{ themes: CustomTheme[] }>(`/api/themes/${id}`, { method: "DELETE" }, "Tema silinemedi.", fetcher)
}
