import { normalizeImagePrompt, normalizeImageSeed } from "@/lib/image/normalization"

type FetchLike = typeof fetch

export type GeneratedImageResponse = {
  imageUrl: string
  verified: true
}

export function createImageRequestCoordinator(
  fetcher: FetchLike,
  concurrency = 3,
  decode?: (url: string) => Promise<void>,
  timeoutMs = 30_000,
) {
  const limit = Math.max(1, Math.min(3, Math.trunc(concurrency) || 1))
  let active = 0
  const waiting: Array<{ cancelled: boolean; start: () => void }> = []
  type InFlightEntry = {
    promise: Promise<GeneratedImageResponse>
    controller: AbortController
    callers: number
    settled: boolean
    cancelled: boolean
    key: string
  }
  const inFlight = new Map<string, InFlightEntry>()
  const failed = new Map<string, number>()

  async function acquire(signal?: AbortSignal) {
    if (active < limit) {
      if (signal?.aborted) throw new Error("Image generation cancelled")
      active += 1
      return true
    }
    if (signal?.aborted) throw new Error("Image generation cancelled")
    await new Promise<void>((resolve, reject) => {
      const waiter = { cancelled: false, start: resolve }
      const onAbort = () => {
        waiter.cancelled = true
        signal?.removeEventListener("abort", onAbort)
        reject(new Error("Image generation cancelled"))
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      waiter.start = () => {
        signal?.removeEventListener("abort", onAbort)
        if (waiter.cancelled) return
        resolve()
      }
      waiting.push(waiter)
    })
    return true
  }

  function release() {
    while (waiting.length) {
      const next = waiting.shift()!
      if (!next.cancelled) {
        next.start()
        return
      }
    }
    active -= 1
  }

  function subscribe(entry: InFlightEntry, signal?: AbortSignal) {
    entry.callers += 1
    let released = false
    const releaseCaller = () => {
      if (released) return
      released = true
      entry.callers -= 1
      if (entry.callers === 0 && !entry.settled) {
        // Nobody wants this job any more: a later caller must get a new one, not this aborted one.
        entry.cancelled = true
        if (inFlight.get(entry.key) === entry) inFlight.delete(entry.key)
        entry.controller.abort()
      }
    }

    if (!signal) {
      void entry.promise.then(releaseCaller, releaseCaller)
      return entry.promise
    }
    if (signal.aborted) {
      releaseCaller()
      return Promise.reject(new Error("Image generation cancelled"))
    }
    return new Promise<GeneratedImageResponse>((resolve, reject) => {
      const onAbort = () => {
        signal.removeEventListener("abort", onAbort)
        releaseCaller()
        reject(new Error("Image generation cancelled"))
      }
      signal.addEventListener("abort", onAbort, { once: true })
      entry.promise.then(
        (value) => {
          signal.removeEventListener("abort", onAbort)
          releaseCaller()
          resolve(value)
        },
        (error) => {
          signal.removeEventListener("abort", onAbort)
          releaseCaller()
          reject(error)
        },
      )
    })
  }

  return function requestImage(
    rawPrompt: string,
    rawSeed: number,
    externalSignal?: AbortSignal,
    onStart?: () => void,
  ) {
    const prompt = normalizeImagePrompt(rawPrompt)
    if (prompt.length < 3) return Promise.reject(new Error("Image prompt is invalid"))
    const seed = normalizeImageSeed(rawSeed)
    const key = `${prompt}\u0000${seed}`
    const existing = inFlight.get(key)
    if (existing) {
      onStart?.()
      return subscribe(existing, externalSignal)
    }
    if ((failed.get(key) ?? 0) > Date.now()) return Promise.reject(new Error("Image generation recently failed"))
    failed.delete(key)

    const controller = new AbortController()
    const entry = {} as InFlightEntry
    const operation = (async () => {
      let acquired = false
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        acquired = await acquire(controller.signal)
        if (controller.signal.aborted) throw new Error("Image generation cancelled")
        // The deadline covers the request itself, not time spent waiting for a slot.
        timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs))
        onStart?.()
        const abortPromise = new Promise<never>((_, reject) => {
          controller.signal.addEventListener("abort", () => reject(new Error("Image generation timed out")), { once: true })
        })
        const response = await Promise.race([
          fetcher("/api/image/generate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prompt, seed }),
            signal: controller.signal,
          }),
          abortPromise,
        ])
        if (!response.ok) throw new Error("Image generation failed")
        const value = await response.json() as { imageUrl?: unknown; verified?: unknown }
        if (typeof value.imageUrl !== "string" || value.verified !== true) {
          throw new Error("Image response was not verified")
        }
        await decode?.(value.imageUrl)
        return { imageUrl: value.imageUrl, verified: true as const }
      } catch (error) {
        if (!entry.cancelled) {
          failed.set(key, Date.now() + 60_000)
          if (failed.size > 64) {
            const oldest = failed.keys().next().value
            if (oldest !== undefined) failed.delete(oldest)
          }
        }
        throw error
      } finally {
        clearTimeout(timer)
        if (acquired) release()
      }
    })()
    entry.promise = operation
    entry.controller = controller
    entry.callers = 0
    entry.settled = false
    entry.cancelled = false
    entry.key = key
    inFlight.set(key, entry)
    void operation.finally(() => {
      entry.settled = true
      if (inFlight.get(key) === entry) inFlight.delete(key)
    }).catch(() => undefined)
    return subscribe(entry, externalSignal)
  }
}

async function decodeGeneratedImage(url: string) {
  const image = new Image()
  image.src = url
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      image.decode(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Image decoding timed out")), 12_000)
      }),
    ])
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("Image could not be decoded")
  } finally {
    clearTimeout(timer)
  }
}

export const requestGeneratedImage = createImageRequestCoordinator(
  (...args) => fetch(...args), 3, decodeGeneratedImage, 30_000,
)
