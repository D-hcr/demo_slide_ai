import LoginScreen from "@/components/auth/LoginScreen"
import { canonicalDevelopmentLoginUrl } from "@/server/config/auth"
import { headers } from "next/headers"
import { redirect } from "next/navigation"

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string }>
}) {
  const requestHeaders = await headers()
  const { from } = await searchParams
  const canonicalUrl = canonicalDevelopmentLoginUrl({
    requestHost: requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host"),
    from,
  })
  if (canonicalUrl) redirect(canonicalUrl)

  return (
    <div className="h-screen bg-zinc-950 text-zinc-100 flex">
      <LoginScreen />
    </div>
  )
}
