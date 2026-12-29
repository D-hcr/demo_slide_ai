import EditorClient from "@/components/editor/EditorClient"

/** Sign-in is enforced by the protected layout; ownership by every document API. */
export default async function EditorPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ panel?: string }>
}) {
  const [{ id }, { panel }] = await Promise.all([params, searchParams])
  // "Open" shows the slides alone, "edit" brings the inspector; otherwise the last choice stands.
  const inspector = panel === "acik" ? true : panel === "kapali" ? false : undefined
  return <EditorClient key={id} docId={id} initialInspector={inspector} />
}
