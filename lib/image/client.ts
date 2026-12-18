import { normalizeImagePrompt, normalizeImageSeed } from "@/lib/image/normalization"

type FetchLike = typeof fetch

export type GeneratedImageResponse = {
  imageUrl: string
  verified: true
}

export function createImageRequestCoordinator(fetcher: FetchLike, concurrency = 3) {
  let active = 0
  const waiting: Array<() => void> = []
  const inFlight = new Map<string, Promise<GeneratedImageResponse>>()

  async function acquire() {
    if (active < concurrency) {
      active += 1
      return
    }
    await new Promise<void>((resolve) => waiting.push(resolve))
    active += 1
  }

  function release() {
    active -= 1
    waiting.shift()?.()
  }

  return function requestImage(rawPrompt: string, rawSeed: number) {
    const prompt = normalizeImagePrompt(rawPrompt)
    if (prompt.length < 3) return Promise.reject(new Error("Image prompt is invalid"))
    const seed = normalizeImageSeed(rawSeed)
    const key = `${prompt}\u0000${seed}`
    const existing = inFlight.get(key)
    if (existing) return existing

    const operation = (async () => {
      await acquire()
      try {
        const response = await fetcher("/api/image/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt, seed }),
        })
        if (!response.ok) throw new Error("Image generation failed")
        const value = await response.json() as { imageUrl?: unknown; verified?: unknown }
        if (typeof value.imageUrl !== "string" || value.verified !== true) {
          throw new Error("Image response was not verified")
        }
        return { imageUrl: value.imageUrl, verified: true as const }
      } finally {
        release()
      }
    })()
    inFlight.set(key, operation)
    void operation.finally(() => {
      if (inFlight.get(key) === operation) inFlight.delete(key)
    }).catch(() => undefined)
    return operation
  }
}

export const requestGeneratedImage = createImageRequestCoordinator(fetch, 3)
