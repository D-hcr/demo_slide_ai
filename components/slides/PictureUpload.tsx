"use client"

import { useRef, useState } from "react"
import { preparePicture, uploadKnowledge } from "@/lib/api/knowledge"
import { IMAGE_EXTENSIONS, uploadProblem } from "@/lib/knowledge/shared"

/** Adds a picture from the computer to the open slide. */
export default function PictureUpload({
  deckId,
  disabled,
  onUploaded,
}: {
  deckId: string
  disabled?: boolean
  onUploaded: (url: string, altText: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState("")

  async function upload(original: File) {
    setError("")
    setProgress(0)
    try {
      const file = await preparePicture(original)
      const problem = uploadProblem(file)
      if (problem) throw new Error(problem)
      const saved = await uploadKnowledge(deckId, file, setProgress)
      if (!saved.url) throw new Error("Bu dosya bir görsel değil.")
      onUploaded(saved.url, saved.fileName)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Görsel yüklenemedi.")
    } finally {
      setProgress(null)
    }
  }

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_EXTENSIONS.map((extension) => `.${extension}`).join(",")}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) void upload(file)
        }}
      />
      <button type="button" className="ui-btn w-full" disabled={disabled || progress !== null} onClick={() => inputRef.current?.click()}>
        {progress === null ? "Bilgisayardan görsel ekle" : `Yükleniyor %${progress}`}
      </button>
      {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
    </div>
  )
}
