"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { Session } from "next-auth"
import Sidebar from "@/components/sidebar/Sidebar"
import type { Presentation } from "@/components/sidebar/PresentationList"
import { PresentationsProvider, type ActiveDeck } from "./presentations-context"

export default function ProtectedChrome({
  user,
  presentations: initialPresentations,
  children,
}: {
  user: Session["user"]
  presentations: Presentation[]
  children: React.ReactNode
}) {
  const [presentations, setPresentations] = useState<Presentation[]>(initialPresentations ?? [])

  // ✅ Server’dan yeni prop geldiyse state’i senkronla (örn router.refresh ile)
  useEffect(() => {
    queueMicrotask(() => setPresentations(initialPresentations ?? []))
  }, [initialPresentations])

  const activeDeckRef = useRef<ActiveDeck | null>(null)

  const refreshPresentations = useCallback(async () => {
    const res = await fetch("/api/documents", { cache: "no-store" })
    if (!res.ok) return
    const docs = (await res.json()) as Presentation[]
    setPresentations(docs)
  }, [])

  return (
    <PresentationsProvider value={{ presentations, refreshPresentations, activeDeckRef }}>
      <div className="app-shell">
        <Sidebar user={user} />
        <main className="app-main">{children}</main>
      </div>
    </PresentationsProvider>
  )
}
