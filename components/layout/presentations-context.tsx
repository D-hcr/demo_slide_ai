"use client"

import { createContext, useContext, type RefObject } from "react"
import type { Presentation } from "@/components/sidebar/PresentationList"

/** The deck open in the editor, so the sidebar can change it without losing edits. */
export type ActiveDeck = {
  id: string
  flush: () => Promise<boolean>
  reload: () => Promise<void>
}

type PresentationsContextValue = {
  presentations: Presentation[]
  refreshPresentations: () => Promise<void>
  activeDeckRef: RefObject<ActiveDeck | null>
}

const PresentationsContext = createContext<PresentationsContextValue | null>(null)

export const PresentationsProvider = PresentationsContext.Provider

export function usePresentations() {
  const value = useContext(PresentationsContext)
  if (!value) throw new Error("usePresentations must be used within the protected layout")
  return value
}
