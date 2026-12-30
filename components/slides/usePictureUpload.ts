"use client"

import { useEffect, useState } from "react"
import { preparePicture, uploadKnowledge } from "@/lib/api/knowledge"
import { pictureProblem, type KnowledgeFile } from "@/lib/knowledge/shared"

export type PictureUploadState =
  | { phase: "idle" }
  | { phase: "uploading"; name: string; progress: number }
  /** Sent; the server is checking and storing it. */
  | { phase: "processing"; name: string }
  | { phase: "ready"; name: string }
  | { phase: "failed"; name: string; error: string }

/** One picture at a time, from the file the person chose to a stored asset. */
export async function uploadPicture(deckId: string, original: File, report: (state: PictureUploadState) => void): Promise<KnowledgeFile | null> {
  const name = original.name
  try {
    const before = pictureProblem({ name, size: 1, type: original.type })
    if (before) throw new Error(before)
    report({ phase: "processing", name })
    const file = await preparePicture(original)
    const problem = pictureProblem(file)
    if (problem) throw new Error(problem)
    report({ phase: "uploading", name, progress: 0 })
    const saved = await uploadKnowledge(deckId, file, (progress) =>
      report(progress < 100 ? { phase: "uploading", name, progress } : { phase: "processing", name }))
    if (!saved.url) throw new Error("Bu dosya bir görsel değil.")
    report({ phase: "ready", name })
    return saved
  } catch (error) {
    report({ phase: "failed", name, error: error instanceof Error ? error.message : "Görsel yüklenemedi." })
    return null
  }
}

export function usePictureUpload(deckId: string) {
  const [state, setState] = useState<PictureUploadState>({ phase: "idle" })
  // "Ready" floats over the editor, so it leaves on its own; a failure stays until closed.
  useEffect(() => {
    if (state.phase !== "ready") return
    const timer = setTimeout(() => setState({ phase: "idle" }), 4_000)
    return () => clearTimeout(timer)
  }, [state])
  return {
    state,
    busy: state.phase === "uploading" || state.phase === "processing",
    upload: (file: File) => uploadPicture(deckId, file, setState),
    fail: (name: string, error: string) => setState({ phase: "failed", name, error }),
    dismiss: () => setState({ phase: "idle" }),
  }
}
