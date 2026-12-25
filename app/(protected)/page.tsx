// /app/(protected)/page.tsx
import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import { listPresentations } from "@/server/documents/list"
import { loadThemeLibrary } from "@/server/theme/library"
import HomeDashboard from "@/components/home/HomeDashboard"
import { editorPath } from "@/components/sidebar/navigation"

export default async function Home({ searchParams }: { searchParams: Promise<{ doc?: string }> }) {
  // Links from before the editor had its own route.
  const { doc } = await searchParams
  if (doc) redirect(editorPath(doc))

  const session = await auth()
  if (!session?.user?.id) redirect("/login?from=/")

  const [recent, library] = await Promise.all([
    listPresentations(session.user.id, 6),
    loadThemeLibrary(session.user.id),
  ])

  return <HomeDashboard recent={recent} themes={library.themes} />
}
