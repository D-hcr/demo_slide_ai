import { afterEach, describe, expect, it, vi } from "vitest"
import { createImageRequestCoordinator } from "../../lib/image/client"
import { MAX_IMAGE_SEED } from "../../lib/image/normalization"
import { withImageGenerationSlot } from "../../server/image/generation"

vi.mock("@/lib/auth", () => ({ auth: async () => ({ user: { id: "test-user" } }) }))

const { POST } = await import("../../app/api/image/generate/route")

function png() {
  const bytes = new Uint8Array(1100)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const dimensions = new DataView(bytes.buffer)
  dimensions.setUint32(16, 1280)
  dimensions.setUint32(20, 720)
  return new Response(bytes, { headers: { "content-type": "image/png" } })
}

function request(body: Record<string, unknown>) {
  return POST(new Request("http://localhost/api/image/generate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }))
}

afterEach(() => vi.unstubAllGlobals())

describe("image generation route", () => {
  it("rejects empty, oversized, wrong-type and missing prompts before upstream work", async () => {
    const upstream = vi.fn()
    vi.stubGlobal("fetch", upstream)
    for (const body of [{ prompt: "" }, { prompt: "x".repeat(1001) }, { prompt: 10 }, {}]) {
      const response = await request(body)
      expect(response.status).toBe(422)
      await expect(response.json()).resolves.toMatchObject({ error: { code: "VALIDATION_ERROR" } })
    }
    expect(upstream).not.toHaveBeenCalled()
  })

  it("retries a provider 502 once and accepts verified binary metadata", async () => {
    const upstream = vi.fn().mockResolvedValueOnce(new Response("unavailable", { status: 502 })).mockImplementationOnce(png)
    vi.stubGlobal("fetch", upstream)
    const response = await request({ prompt: "Computer systems diagram", seed: MAX_IMAGE_SEED })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      verified: true, mimeType: "image/png", width: 1280, height: 720, byteLength: 1100,
    })
    expect(upstream).toHaveBeenCalledTimes(2)
  })

  it("reports 502 after two failed upstream attempts", async () => {
    const upstream = vi.fn(async () => new Response("unavailable", { status: 502 }))
    vi.stubGlobal("fetch", upstream)
    expect((await request({ prompt: "Computer systems diagram" })).status).toBe(502)
    expect(upstream).toHaveBeenCalledTimes(2)
  })

  it("rejects HTML without an automatic repeat", async () => {
    const upstream = vi.fn(async () => new Response("<html>oops</html>", { headers: { "content-type": "text/html" } }))
    vi.stubGlobal("fetch", upstream)
    expect((await request({ prompt: "Computer systems diagram" })).status).toBe(502)
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it("bounds concurrent server operations and releases capacity", async () => {
    const gate = Promise.withResolvers<void>()
    const active = Array.from({ length: 3 }, () => withImageGenerationSlot(() => gate.promise))
    await expect(withImageGenerationSlot(async () => undefined)).rejects.toMatchObject({ code: "IMAGE_BUSY" })
    gate.resolve()
    await Promise.all(active)
    await expect(withImageGenerationSlot(async () => "available")).resolves.toBe("available")
  })
})

describe("image client", () => {
  const generated = () => Response.json({ imageUrl: "https://image.pollinations.ai/test", verified: true })

  it("normalizes legacy prompts and unsigned seeds before the API call", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => generated())
    const generate = createImageRequestCoordinator(fetcher)
    await expect(generate("  ", 0)).rejects.toThrow("Image prompt is invalid")
    expect(fetcher).not.toHaveBeenCalled()
    await generate("  Computer    diagram  ", 4_294_967_295)
    expect(fetcher).toHaveBeenCalledWith("/api/image/generate", expect.objectContaining({
      body: JSON.stringify({ prompt: "Computer diagram", seed: MAX_IMAGE_SEED }),
    }))
  })

  it("coalesces the same request and never runs more than three", async () => {
    const gate = Promise.withResolvers<void>()
    let active = 0
    let peak = 0
    const fetcher = vi.fn(async () => {
      peak = Math.max(peak, ++active)
      await gate.promise
      active -= 1
      return generated()
    })
    const generate = createImageRequestCoordinator(fetcher)
    const jobs = Array.from({ length: 8 }, (_, seed) => generate("Computer diagram", seed))
    expect(generate("Computer diagram", 0)).toBe(jobs[0])
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3))
    gate.resolve()
    await Promise.all(jobs)
    expect(peak).toBe(3)
    expect(fetcher).toHaveBeenCalledTimes(8)
  })

  it("starts fresh when a cancelled job is requested again at once, as React effects do in development", async () => {
    const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new Error("aborted")
      return generated()
    })
    const generate = createImageRequestCoordinator(fetcher as typeof fetch)
    const first = new AbortController()
    const cancelled = generate("Computer diagram", 1, first.signal)
    first.abort()
    const second = generate("Computer diagram", 1, new AbortController().signal)
    await expect(cancelled).rejects.toThrow("cancelled")
    await expect(second).resolves.toMatchObject({ verified: true })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("does not remember a cancelled request as a failure", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise<Response>(() => undefined))
      .mockImplementation(async () => generated())
    const generate = createImageRequestCoordinator(fetcher)
    const first = new AbortController()
    const cancelled = generate("Computer diagram", 1, first.signal)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    first.abort()
    await expect(cancelled).rejects.toThrow("cancelled")
    await new Promise((resolve) => setTimeout(resolve, 0))
    await expect(generate("Computer diagram", 1)).resolves.toMatchObject({ verified: true })
  })

  it("requires decoding, suppresses repeated failures, and retries only the requested visual", async () => {
    const fetcher = vi.fn(async () => generated())
    const decode = vi.fn<(url: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error("Decode failed"))
      .mockResolvedValue(undefined)
    const generate = createImageRequestCoordinator(fetcher, 3, decode)
    await expect(generate("Computer diagram", 1)).rejects.toThrow("Decode failed")
    await expect(generate("Computer diagram", 1)).rejects.toThrow("recently failed")
    expect(fetcher).toHaveBeenCalledTimes(1)
    await expect(generate("Computer diagram", 2)).resolves.toMatchObject({ verified: true })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(decode).toHaveBeenCalledTimes(2)
  })

  it("times out a stuck image job and releases the coordinator slot", async () => {
    const generate = createImageRequestCoordinator(
      async () => new Promise<Response>(() => undefined),
      1,
      undefined,
      5,
    )
    await expect(generate("Computer diagram", 9)).rejects.toThrow()
  })

  it("aborts a stale queued job without consuming the next slot", async () => {
    const gate = Promise.withResolvers<void>()
    const fetcher = vi.fn(async () => {
      await gate.promise
      return generated()
    })
    const generate = createImageRequestCoordinator(fetcher, 1)
    const active = generate("Active diagram", 1)
    const staleController = new AbortController()
    const stale = generate("Stale diagram", 2, staleController.signal)
    staleController.abort()
    await expect(stale).rejects.toThrow("cancelled")
    gate.resolve()
    await active
    await expect(generate("Next diagram", 3)).resolves.toMatchObject({ verified: true })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
