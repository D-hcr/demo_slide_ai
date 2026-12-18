export type SignInGate = {
  isPending(): boolean
  tryAcquire(): boolean
  release(): void
}

export function createSignInGate(): SignInGate {
  let pending = false
  return {
    isPending: () => pending,
    tryAcquire() {
      if (pending) return false
      pending = true
      return true
    },
    release() {
      pending = false
    },
  }
}

export async function startSingleSignIn(
  gate: SignInGate,
  operation: () => Promise<unknown>
) {
  if (!gate.tryAcquire()) return false
  try {
    await operation()
    return true
  } catch (error) {
    gate.release()
    throw error
  }
}
