"use client";

import { useRef, useState } from "react";
import { signIn, signOut, useSession } from "next-auth/react";
import Image from "next/image";
import { createSignInGate, startSingleSignIn } from "@/lib/auth/signInGuard";

export default function AuthStatus() {
  const { data: session, status } = useSession();
  const gate = useRef(createSignInGate());
  const [signInPending, setSignInPending] = useState(false);

  async function handleSignIn() {
    if (gate.current.isPending()) return;
    setSignInPending(true);
    try {
      await startSingleSignIn(gate.current, () => signIn("google", { redirectTo: "/" }));
    } catch {
      setSignInPending(false);
    }
  }

  if (status === "loading") {
    return <p>Yükleniyor...</p>;
  }

  if (!session) {
    return (
      <button
        type="button"
        onClick={handleSignIn}
        disabled={signInPending}
        aria-busy={signInPending}
        className="rounded-lg bg-black px-6 py-3 text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {signInPending ? "Google'a yönlendiriliyor…" : "Google ile giriş yap"}
      </button>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4">
      {session.user?.image && (
        <Image
          src={session.user.image}
          alt="User avatar"
          width={64}
          height={64}
          className="rounded-full"
        />
      )}

      <p className="text-lg font-medium">
        Hoş geldin {session.user?.name}
      </p>

      <p className="text-sm text-zinc-500">
        {session.user?.email}
      </p>

      <button
        onClick={() => signOut()}
        className="rounded-lg bg-red-500 px-6 py-3 text-white hover:bg-red-600"
      >
        Çıkış yap
      </button>
    </div>
  );
}
