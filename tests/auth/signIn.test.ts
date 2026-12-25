import { encode, decode } from "@auth/core/jwt"
import { describe, expect, it, vi } from "vitest"
import { createSignInGate, startSingleSignIn } from "../../lib/auth/signInGuard"
import {
  canonicalDevelopmentLoginUrl,
  resolveAuthEnvironment,
} from "../../server/config/auth"

const environment = {
  NODE_ENV: "development",
  APP_ORIGIN: "http://localhost:3002",
  AUTH_URL: "http://localhost:3002",
  AUTH_SECRET: "a".repeat(32),
  AUTH_TRUST_HOST: "false",
  GOOGLE_CLIENT_ID: "client.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "secret-with-safe-length",
}

describe("Google sign-in single-flight guard", () => {
  it("starts one request for one click and remains locked while redirect is pending", async () => {
    const gate = createSignInGate()
    const request = vi.fn(async () => undefined)
    await expect(startSingleSignIn(gate, request)).resolves.toBe(true)
    expect(request).toHaveBeenCalledTimes(1)
    expect(gate.isPending()).toBe(true)
  })

  it("blocks double-click and concurrent requests synchronously", async () => {
    const gate = createSignInGate()
    let complete: (() => void) | undefined
    const request = vi.fn(() => new Promise<void>((resolve) => { complete = resolve }))
    const first = startSingleSignIn(gate, request)
    await expect(startSingleSignIn(gate, request)).resolves.toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
    complete?.()
    await expect(first).resolves.toBe(true)
  })

  it("releases the guard after failure so the user can retry", async () => {
    const gate = createSignInGate()
    await expect(startSingleSignIn(gate, async () => { throw new Error("network") })).rejects.toThrow("network")
    expect(gate.isPending()).toBe(false)
    const retry = vi.fn(async () => undefined)
    await expect(startSingleSignIn(gate, retry)).resolves.toBe(true)
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

describe("OAuth origin and configuration", () => {
  it("redirects a LAN login page to the configured development auth origin", () => {
    expect(canonicalDevelopmentLoginUrl({
      requestHost: "192.168.1.8:3002",
      from: "/",
      env: environment,
    })).toBe("http://localhost:3002/login?from=%2F")
    expect(canonicalDevelopmentLoginUrl({
      requestHost: "localhost:3002",
      env: environment,
    })).toBeNull()
  })

  it("validates required auth configuration and matching origins", () => {
    expect(resolveAuthEnvironment(environment)).toMatchObject({ trustHost: false })
    expect(() => resolveAuthEnvironment({ ...environment, AUTH_SECRET: "short" }))
      .toThrow("at least 32")
    expect(() => resolveAuthEnvironment({ ...environment, APP_ORIGIN: "http://192.168.1.8:3002" }))
      .toThrow("same origin")
    expect(() => resolveAuthEnvironment({
      ...environment,
      NODE_ENV: "production",
      APP_ORIGIN: "http://app.example.com",
      AUTH_URL: "http://app.example.com",
    })).toThrow("HTTPS")
    expect(resolveAuthEnvironment({ ...environment, NODE_ENV: "production" }).authUrl.hostname)
      .toBe("localhost")
  })

  it("keeps PKCE cookies bound to the configured secret and cookie name", async () => {
    const cookieName = "authjs.pkce.code_verifier"
    const token = await encode({
      token: { value: "verifier", provider: "google" },
      secret: environment.AUTH_SECRET,
      salt: cookieName,
      maxAge: 900,
    })
    await expect(decode({ token, secret: environment.AUTH_SECRET, salt: cookieName }))
      .resolves.toMatchObject({ value: "verifier", provider: "google" })
    await expect(decode({ token, secret: "b".repeat(32), salt: cookieName }))
      .rejects.toThrow("decryption secret")
  })
})
