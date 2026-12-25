import EditorClient from "@/components/editor/EditorClient"

/** Sign-in is enforced by the protected layout; ownership by every document API. */
export default async function EditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <EditorClient key={id} docId={id} />
}
