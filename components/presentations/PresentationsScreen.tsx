"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import PresentationList from "@/components/sidebar/PresentationList"
import { editorPath } from "@/components/sidebar/navigation"
import { usePresentations } from "@/components/layout/presentations-context"
import { usePresentationActions } from "@/components/sidebar/usePresentationActions"

export default function PresentationsScreen() {
  const router = useRouter()
  const { presentations } = usePresentations()
  const { error, rename, duplicate, remove } = usePresentationActions()
  const [navigating, startNavigation] = useTransition()

  return (
    <div className="app-page">
      <div className="mx-auto max-w-5xl">
        <h1 className="mb-4 text-2xl font-semibold tracking-tight text-ink">Sunumlar</h1>
        <PresentationList
          items={presentations}
          error={error}
          newPending={navigating}
          onNew={() => startNavigation(() => router.push("/new"))}
          onSelect={(id) => router.push(editorPath(id))}
          onRename={(id, title) => void rename(id, title)}
          onDelete={(id) => void remove(id, presentations.find((item) => item.id === id)?.title ?? "Bu")}
          onDuplicate={(id) => void duplicate(id)}
        />
      </div>
    </div>
  )
}
