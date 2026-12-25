import { auth } from "@/lib/auth"

export default async function ProfilePage() {
  const session = await auth()

  return (
    <div className="app-page">
      <div className="mx-auto max-w-3xl">
        <h1 className="mb-4 text-2xl font-semibold tracking-tight text-ink">Profil</h1>
        <div className="ui-card p-6">
          <dl className="space-y-3 text-sm">
            <div className="flex gap-3"><dt className="w-24 shrink-0 text-muted">Ad</dt><dd className="min-w-0 break-words text-ink">{session?.user?.name ?? "-"}</dd></div>
            <div className="flex gap-3"><dt className="w-24 shrink-0 text-muted">E-posta</dt><dd className="min-w-0 break-words text-ink">{session?.user?.email ?? "-"}</dd></div>
          </dl>
        </div>
      </div>
    </div>
  )
}
