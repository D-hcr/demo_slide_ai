import { fetchVerifiedImage, ImageSecurityError } from "@/lib/export/imageData"
import { normalizeImagePrompt, normalizeImageSeed } from "@/lib/image/normalization"

type VerifyImage = typeof fetchVerifiedImage

let active = 0

export async function withImageGenerationSlot<T>(run: () => Promise<T>) {
  if (active >= 3) throw new ImageSecurityError("IMAGE_BUSY", "Image generation is busy")
  active += 1
  try {
    return await run()
  } finally {
    active -= 1
  }
}

export async function generateAndVerifyImage(args: {
  prompt: string
  seed: number
  model?: string
  attempts?: number
  verify?: VerifyImage
  wait?: (milliseconds: number) => Promise<void>
}) {
  const prompt = normalizeImagePrompt(args.prompt)
  if (prompt.length < 3) throw new ImageSecurityError("IMAGE_PROMPT_INVALID", "Image prompt is invalid")
  const seed = normalizeImageSeed(args.seed)
  const attempts = Math.min(2, Math.max(1, args.attempts ?? 2))
  const verify = args.verify ?? fetchVerifiedImage
  const wait = args.wait ?? ((milliseconds) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)))
  let lastError: unknown

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const model = args.model ? `&model=${encodeURIComponent(args.model)}` : ""
    const imageUrl = [
      `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}`,
      `?width=1280&height=720&seed=${seed}&v=${Date.now()}-${attempt}${model}`,
    ].join("")
    try {
      const verified = await verify(imageUrl, { timeoutMs: 25_000 })
      return { imageUrl, verified }
    } catch (error) {
      lastError = error
      const retryable = error instanceof ImageSecurityError && (
        error.code === "IMAGE_TIMEOUT" ||
        error.code === "IMAGE_NETWORK_ERROR" ||
        (error.code === "IMAGE_FETCH_FAILED" &&
          (error.upstreamStatus === 429 || (error.upstreamStatus ?? 0) >= 500))
      )
      if (!retryable || attempt === attempts - 1) throw error
      await wait(350 * (attempt + 1))
    }
  }
  throw lastError
}
