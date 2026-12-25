import { afterEach, describe, expect, it, vi } from "vitest"
import {
  fetchImageAsDataUri,
  fetchVerifiedImage,
  validateImageUrl,
} from "../../lib/export/imageData"
import { readFile } from "node:fs/promises"

const productionEnv = {
  NODE_ENV: "production",
  IMAGE_FETCH_ALLOWED_HOSTS: "images.example.com,image.pollinations.ai",
  APP_ORIGIN: "https://app.example.com",
}
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function verifiedPng(width = 1280, height = 720, size = 1_100) {
  const bytes = Buffer.alloc(size)
  Buffer.from(png).copy(bytes)
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

function imageResponse(
  body: BodyInit | null = png.buffer,
  headers: Record<string, string> = { "content-type": "image/png" },
  status = 200
) {
  return new Response(body, { status, headers })
}

async function expectSecurityCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ code })
}

afterEach(() => {
  vi.useRealTimers()
})

describe("SSRF-safe image retrieval", () => {
  it("accepts an allowlisted HTTPS image with a valid signature", async () => {
    const fetchImpl = vi.fn(async () => imageResponse())
    const result = await fetchImageAsDataUri("https://images.example.com/a.png", {
      env: productionEnv,
      fetchImpl,
    })
    expect(result).toBe(`data:image/png;base64,${Buffer.from(png).toString("base64")}`)
    expect(fetchImpl).toHaveBeenCalledOnce()
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL("https://images.example.com/a.png"),
      expect.objectContaining({ redirect: "manual" })
    )
  })

  it.each([
    ["untrusted domain", "https://evil.example/a.png", "HOST_NOT_ALLOWED"],
    ["HTTP", "http://images.example.com/a.png", "INSECURE_PROTOCOL"],
    ["localhost", "https://localhost/a.png", "PRIVATE_ADDRESS"],
    ["private IPv4", "https://10.2.3.4/a.png", "PRIVATE_ADDRESS"],
    ["integer loopback", "https://2130706433/a.png", "PRIVATE_ADDRESS"],
    ["IPv6 loopback", "https://[::1]/a.png", "PRIVATE_ADDRESS"],
    ["IPv6 private", "https://[fd00::1]/a.png", "PRIVATE_ADDRESS"],
    ["IPv4-mapped IPv6 loopback", "https://[::ffff:7f00:1]/a.png", "PRIVATE_ADDRESS"],
    ["metadata endpoint", "https://169.254.169.254/latest/meta-data", "PRIVATE_ADDRESS"],
    ["invalid protocol", "file:///etc/passwd", "INSECURE_PROTOCOL"],
    ["URL credentials", "https://user:pass@images.example.com/a.png", "URL_CREDENTIALS"],
    ["unexpected port", "https://images.example.com:444/a.png", "UNEXPECTED_PORT"],
  ])("rejects %s before fetch", async (_label, url, code) => {
    const fetchImpl = vi.fn(async () => imageResponse())
    await expectSecurityCode(fetchImageAsDataUri(url, { env: productionEnv, fetchImpl }), code)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("rejects redirects without following the target", async () => {
    const fetchImpl = vi.fn(async () =>
      imageResponse(null, { location: "https://evil.example/a.png" }, 302)
    )
    await expectSecurityCode(
      fetchImageAsDataUri("https://images.example.com/a.png", { env: productionEnv, fetchImpl }),
      "REDIRECT_REJECTED"
    )
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it("enforces declared and streaming byte limits", async () => {
    await expectSecurityCode(
      fetchImageAsDataUri("https://images.example.com/a.png", {
        env: productionEnv,
        maxBytes: 8,
        fetchImpl: async () => imageResponse(png, {
          "content-type": "image/png",
          "content-length": "9",
        }),
      }),
      "IMAGE_TOO_LARGE"
    )

    await expectSecurityCode(
      fetchImageAsDataUri("https://images.example.com/a.png", {
        env: productionEnv,
        maxBytes: 8,
        fetchImpl: async () => imageResponse(new Uint8Array([...png, 0x00])),
      }),
      "IMAGE_TOO_LARGE"
    )
  })

  it("rejects incorrect MIME and invalid image signatures", async () => {
    await expectSecurityCode(
      fetchImageAsDataUri("https://images.example.com/a.png", {
        env: productionEnv,
        fetchImpl: async () => imageResponse(png, { "content-type": "text/html" }),
      }),
      "MIME_NOT_ALLOWED"
    )
    await expectSecurityCode(
      fetchImageAsDataUri("https://images.example.com/a.png", {
        env: productionEnv,
        fetchImpl: async () => imageResponse(new TextEncoder().encode("not an image")),
      }),
      "INVALID_SIGNATURE"
    )
  })

  it("validates data URI type, signature, and decoded size", async () => {
    const valid = `data:image/png;base64,${Buffer.from(png).toString("base64")}`
    await expect(fetchImageAsDataUri(valid, { maxBytes: png.length })).resolves.toBe(valid)
    await expectSecurityCode(fetchImageAsDataUri(valid, { maxBytes: png.length - 1 }), "IMAGE_TOO_LARGE")
    await expectSecurityCode(
      fetchImageAsDataUri(`data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`),
      "MIME_NOT_ALLOWED"
    )
  })

  it("resolves relative URLs only against configured APP_ORIGIN", () => {
    const resolved = validateImageUrl("/assets/image.png", {
      ...productionEnv,
      IMAGE_FETCH_ALLOWED_HOSTS: "evil.example",
    })
    expect(resolved.origin).toBe("https://app.example.com")
    expect(() => validateImageUrl("/assets/image.png", { NODE_ENV: "production" })).toThrowError(
      "Image URL is invalid"
    )
  })

  it("aborts the response body on timeout and clears timers", async () => {
    vi.useFakeTimers()
    const fetchImpl = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))
        })
    )
    const pending = fetchImageAsDataUri("https://images.example.com/a.png", {
      env: productionEnv,
      fetchImpl,
      timeoutMs: 50,
    })
    const assertion = expectSecurityCode(pending, "IMAGE_TIMEOUT")
    await vi.advanceTimersByTimeAsync(50)
    await assertion
    expect(vi.getTimerCount()).toBe(0)
  })

  it("accepts only a non-trivial image with readable minimum dimensions", async () => {
    const bytes = verifiedPng()
    await expect(fetchVerifiedImage("https://images.example.com/a.png", {
      env: productionEnv,
      fetchImpl: async () => imageResponse(bytes),
    })).resolves.toMatchObject({ mimeType: "image/png", width: 1280, height: 720, byteLength: bytes.length })

    await expectSecurityCode(fetchVerifiedImage("https://images.example.com/tiny.png", {
      env: productionEnv,
      fetchImpl: async () => imageResponse(verifiedPng(64, 64)),
    }), "IMAGE_DIMENSIONS_TOO_SMALL")
    await expectSecurityCode(fetchVerifiedImage("https://images.example.com/empty.png", {
      env: productionEnv,
      fetchImpl: async () => imageResponse(new Uint8Array()),
    }), "INVALID_SIGNATURE")
  })

  it("keeps failed generation retryable and never persists before browser decoding", async () => {
    const source = await readFile("components/slides/SlideImage.tsx", "utf8")
    expect(source).toContain('setStatus("failed")')
    expect(source).toContain("displayedUrl === failedUrl")
    expect(source).toContain("Tekrar dene")
    expect(source.indexOf("await requestGeneratedImage(")).toBeLessThan(source.indexOf("onGeneratedRef.current?.(value.imageUrl)"))
  })
})
