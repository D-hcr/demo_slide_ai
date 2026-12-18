import { fetchVerifiedImage, ImageSecurityError } from "@/lib/export/imageData"
import { normalizeImagePrompt, normalizeImageSeed } from "@/lib/image/normalization"

type VerifyImage = typeof fetchVerifiedImage

const RETRYABLE_IMAGE_CODES = new Set([
  "IMAGE_TIMEOUT",
  "IMAGE_FETCH_FAILED",
  "EMPTY_BODY",
  "MIME_NOT_ALLOWED",
  "INVALID_SIGNATURE",
  "IMAGE_TOO_SMALL",
  "IMAGE_DIMENSIONS_INVALID",
  "IMAGE_DIMENSIONS_TOO_SMALL",
])

export async function generateAndVerifyImage(args: {
  prompt: string
  seed: number
  model?: string
  attempts?: number
  verify?: VerifyImage
  wait?: (milliseconds: number) => Promise<void>
}) {
  const prompt = normalizeImagePrompt(args.prompt)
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
      const retryable = error instanceof ImageSecurityError && RETRYABLE_IMAGE_CODES.has(error.code)
      if (!retryable || attempt === attempts - 1) throw error
      await wait(350 * (attempt + 1))
    }
  }
  throw lastError
}
