import NewPresentationComposer from "@/components/new/NewPresentationComposer"
import { slideThemes } from "@/lib/slideThemes"
import { customThemeIdFrom } from "@/lib/theme/themeChoices"
import { LIMITS } from "@/server/validation/limits"

export default async function NewPresentationPage({ searchParams }: { searchParams: Promise<{ theme?: string; topic?: string }> }) {
  const { theme, topic } = await searchParams
  const initialTheme = slideThemes.find((item) => item.name === theme)?.name
    ?? (typeof theme === "string" && customThemeIdFrom(theme) ? theme : "")
  // Only fills the box: nothing is created until the user submits the form.
  const initialTopic = typeof topic === "string" ? topic.slice(0, LIMITS.topicCharacters) : ""
  return <NewPresentationComposer key={`${initialTheme}:${initialTopic}`} initialTheme={initialTheme} initialTopic={initialTopic} />
}
