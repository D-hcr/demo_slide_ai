// /app/(protected)/page.tsx
import { redirect } from "next/navigation"
import PresentationThread from "@/components/home/PresentationThread"
import QuickCreate from "@/components/home/QuickCreate"
import { editorPath } from "@/components/sidebar/navigation"
import { slideThemes } from "@/lib/slideThemes"
import { customThemeIdFrom } from "@/lib/theme/themeChoices"
import { LIMITS } from "@/server/validation/limits"

type Search = { doc?: string; sunum?: string; theme?: string; topic?: string }

/** Sign-in is enforced by the protected layout; ownership by every document API. */
export default async function Home({ searchParams }: { searchParams: Promise<Search> }) {
  const { doc, sunum, theme, topic } = await searchParams
  // Links from before the editor had its own route.
  if (doc) redirect(editorPath(doc))
  // A finished presentation keeps its own address, so a reload brings the conversation back.
  if (typeof sunum === "string" && sunum) return <PresentationThread key={sunum} deckId={sunum} />

  const initialTheme = slideThemes.find((item) => item.name === theme)?.name
    ?? (typeof theme === "string" && customThemeIdFrom(theme) ? theme : "")
  // Only fills the box: nothing is created until the user sends it.
  const initialTopic = typeof topic === "string" ? topic.slice(0, LIMITS.topicCharacters) : ""
  return <QuickCreate key={`${initialTheme}:${initialTopic}`} initialTheme={initialTheme} initialTopic={initialTopic} />
}
