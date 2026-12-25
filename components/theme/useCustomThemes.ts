"use client"

import { useCallback, useEffect, useState } from "react"
import { listThemes } from "@/lib/api/themes"
import type { CustomTheme } from "@/types/slide"

/** The signed-in user's slide themes, kept on the server. */
export function useCustomThemes() {
  const [themes, setThemes] = useState<CustomTheme[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      const result = await listThemes()
      setThemes(result.themes)
      setError(null)
    } catch {
      setError("Temalarınız yüklenemedi.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    queueMicrotask(() => void reload())
  }, [reload])

  return { themes, setThemes, loading, error, reload }
}
