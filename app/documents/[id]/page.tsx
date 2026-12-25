// /app/documents/[id]/page.tsx
import { redirect } from "next/navigation"
import { editorPath } from "@/components/sidebar/navigation"

/** Old links keep working; the editor checks sign-in and ownership itself. */
export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(editorPath(id))
}
