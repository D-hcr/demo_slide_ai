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
    <div className="flex h-full w-full items-center justify-center">
      <div className="flex flex-col items-center gap-6 rounded-2xl bg-neutral-900 px-10 py-12 shadow-xl">
        <h1 className="text-2xl font-semibold text-white">Sunum oluşturmak için giriş yap</h1>

        <p className="text-sm text-neutral-400 text-center max-w-xs">
          Yapay zeka destekli sunumlar oluşturmak ve düzenlemek için Google hesabınla giriş yapabilirsin.
        </p>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={pending}
          aria-busy={pending}
          className="flex items-center gap-3 rounded-lg bg-white px-6 py-3 text-sm font-medium text-black transition hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <FcGoogle size={20} />
          {pending ? "Google'a yönlendiriliyor…" : "Google ile giriş yap"}
        </button>

        {error && <p role="alert" className="max-w-xs text-center text-sm text-red-400">{error}</p>}
      </div>
    </div>
  )
}
