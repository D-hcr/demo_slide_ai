import { redirect } from "next/navigation"

/** Creation lives on the main screen; old links keep their topic and theme. */
export default async function NewPresentationPage({ searchParams }: { searchParams: Promise<{ theme?: string; topic?: string }> }) {
  const { theme, topic } = await searchParams
  const query = new URLSearchParams()
  if (typeof theme === "string" && theme) query.set("theme", theme)
  if (typeof topic === "string" && topic) query.set("topic", topic)
  redirect(query.size ? `/?${query}` : "/")
}
