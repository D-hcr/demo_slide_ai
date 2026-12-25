"use client"

import { useRef, useState } from "react"
import { signIn } from "next-auth/react"
import { FcGoogle } from "react-icons/fc"
import { createSignInGate, startSingleSignIn } from "@/lib/auth/signInGuard"

export default function LoginScreen() {
  const gate = useRef(createSignInGate())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleGoogleSignIn() {
    if (gate.current.isPending()) return
    setPending(true)
    setError(null)
    try {
      await startSingleSignIn(gate.current, () => signIn("google", { redirectTo: "/" }))
    } catch {
      setPending(false)
      setError("Google ile giriş başlatılamadı. Lütfen tekrar deneyin.")
    }
  }

  return (
    <div className="flex w-full items-center justify-center">
      <div className="flex flex-col items-center gap-6 ui-card px-10 py-12">
        <h1 className="text-center text-2xl font-semibold text-ink">Sunum oluşturmak için giriş yap</h1>

        <p className="max-w-xs text-center text-sm text-muted">
          Yapay zeka destekli sunumlar oluşturmak ve düzenlemek için Google hesabınla giriş yapabilirsin.
        </p>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={pending}
          aria-busy={pending}
          className="ui-btn ui-lg gap-3"
        >
          <FcGoogle size={20} />
          {pending ? "Google'a yönlendiriliyor…" : "Google ile giriş yap"}
        </button>

        {error && <p role="alert" className="max-w-xs text-center text-sm text-danger">{error}</p>}
      </div>
    </div>
  )
}
