import { LIMITS } from "@/server/validation/limits"

export const MAX_IMAGE_SEED = 2_147_483_647

export function normalizeImagePrompt(value: string) {
  return value.trim().replace(/\s+/g, " ").slice(0, LIMITS.imagePromptCharacters)
}

export function normalizeImageSeed(value: number) {
  if (!Number.isFinite(value)) return 0
  return Math.abs(Math.trunc(value)) % (MAX_IMAGE_SEED + 1)
}
