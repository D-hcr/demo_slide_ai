"use client"

import { useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { usePresentations } from "@/components/layout/presentations-context"
import { readApiError } from "@/lib/api/clientError"
import { editorPath } from "./navigation"

/** Rename, duplicate and delete, shared by the sidebar and the presentations page. */
export function usePresentationActions() {
  const router = useRouter()
  const pathname = usePathname()
  const { refreshPresentations, activeDeckRef } = usePresentations()
  const [error, setError] = useState<string | null>(null)

  async function mutate(url: string, init: RequestInit, fallback: string) {
    setError(null)
    try {
      const res = await fetch(url, init)
      if (!res.ok) {
        setError(await readApiError(res, fallback))
        return null
      }
      const body = await res.json().catch(() => null) as { id?: string } | null
      await refreshPresentations()
      return body ?? {}
    } catch {
      setError(fallback)
      return null
    }
  }

  return {
    error,
    async rename(id: string, title: string) {
      const open = activeDeckRef.current?.id === id ? activeDeckRef.current : null
      // Unsaved edits go first; afterwards the editor adopts the new name and version.
      if (open && !await open.flush()) return setError("Önce açık sunumdaki değişiklikler kaydedilmeli.")
      const renamed = await mutate(`/api/documents/${id}/meta`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      }, "Başlık değiştirilemedi.")
      if (renamed && open) await open.reload()
    },
    async duplicate(id: string) {
      const open = activeDeckRef.current?.id === id ? activeDeckRef.current : null
      if (open && !await open.flush()) return setError("Önce açık sunumdaki değişiklikler kaydedilmeli.")
      const created = await mutate(`/api/documents/${id}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }, "Sunum çoğaltılamadı.")
      if (created?.id) router.push(editorPath(created.id))
    },
    async remove(id: string, title: string) {
      if (!window.confirm(`“${title}” sunumu silinsin mi?`)) return
      const deleted = await mutate(`/api/documents/${id}`, { method: "DELETE" }, "Sunum silinemedi.")
      if (deleted && pathname === editorPath(id)) router.push("/presentations")
    },
  }
}
