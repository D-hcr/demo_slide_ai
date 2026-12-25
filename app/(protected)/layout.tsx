import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import SessionProvider from "@/components/ui/SessionProvider"
import ProtectedChrome from "@/components/layout/ProtectedChrome"

import { listPresentations } from "@/server/documents/list"

export default async function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session?.user?.id) redirect("/login?from=/")

  // ✅ Sidebar listesi için sunumları burada çek (About/Profile’da da görünsün)
  const presentations = await listPresentations(session.user.id)

  return (
    <SessionProvider session={session}>
      <ProtectedChrome user={session.user} presentations={presentations}>
        {children}
      </ProtectedChrome>
    </SessionProvider>
  )
}
