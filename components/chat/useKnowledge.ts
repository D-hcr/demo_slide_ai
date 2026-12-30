"use client"

import { useCallback, useEffect, useState } from "react"
import { deleteKnowledge, listKnowledge, preparePicture, uploadKnowledge, type KnowledgeState } from "@/lib/api/knowledge"
import { uploadProblem, type KnowledgeFile, type SourceMode } from "@/lib/knowledge/shared"
import type { PendingUpload } from "./KnowledgePanel"

const EMPTY: KnowledgeState = { available: true, files: [] }

/** The files of one presentation: list, upload, remove, and polling while processing. */
export function useKnowledge(deckId: string | null) {
  // Kept with the presentation it belongs to, so another one never shows these files.
  const [loaded, setLoaded] = useState<{ deckId: string; value: KnowledgeState } | null>(null)
  const state = loaded && loaded.deckId === deckId ? loaded.value : EMPTY
  const [uploads, setUploads] = useState<PendingUpload[]>([])
  const [mode, setMode] = useState<SourceMode>("sources")
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((value) => value + 1), [])

  useEffect(() => {
    if (!deckId) return
    const controller = new AbortController()
    listKnowledge(deckId, controller.signal)
      .then((value) => setLoaded({ deckId, value }))
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Dosya listesi alınamadı.")
      })
    return () => controller.abort()
  }, [deckId, revision])

  const processing = state.files.some((file) => file.status === "processing" || file.status === "uploading")
  useEffect(() => {
    if (!processing) return
    const timer = setTimeout(refresh, 2_000)
    return () => clearTimeout(timer)
  }, [processing, loaded, refresh])

  async function upload(files: File[], ensureDeckId: () => Promise<string>, onImage?: (file: KnowledgeFile) => void) {
    setError("")
    for (const original of files) {
      const key = crypto.randomUUID()
      const update = (patch: Partial<PendingUpload>) =>
        setUploads((list) => list.map((item) => item.key === key ? { ...item, ...patch } : item))
      setUploads((list) => [...list, { key, fileName: original.name, progress: 0 }])
      try {
        const file = await preparePicture(original)
        const problem = uploadProblem(file)
        if (problem) throw new Error(problem)
        const saved = await uploadKnowledge(await ensureDeckId(), file, (progress) => update({ progress }))
        if (saved.kind === "image") onImage?.(saved)
        setUploads((list) => list.filter((item) => item.key !== key))
        refresh()
      } catch (reason) {
        update({ error: reason instanceof Error ? reason.message : "Dosya yüklenemedi." })
      }
    }
  }

  async function remove(file: KnowledgeFile) {
    if (!deckId) return
    setError("")
    try {
      await deleteKnowledge(deckId, file.id)
      refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Dosya kaldırılamadı.")
    }
  }

  const notice = !state.available
    ? "Doküman özellikleri henüz etkin değil: veritabanı migration'ı uygulanmamış."
    : error || state.search?.configurationError || undefined

  return {
    ...state,
    uploads,
    mode,
    setMode,
    notice,
    upload,
    remove,
    refresh,
    dismiss: (key: string) => setUploads((list) => list.filter((item) => item.key !== key)),
    hasDocuments: state.files.some((file) => file.kind === "document"),
  }
}
