import { LIMITS } from "@/server/validation/limits"

export const MAX_IMAGE_SEED = 2_147_483_647

export function normalizeImagePrompt(value: string) {
  const compact = value.trim().replace(/\s+/g, " ")
  let prompt = ""
  let encodedLength = 0
  for (const character of compact) {
    if (/^[\uD800-\uDFFF]$/.test(character)) continue
    encodedLength += encodeURIComponent(character).length
    if (prompt.length + character.length > LIMITS.imagePromptCharacters || encodedLength > 1_700) break
    prompt += character
  }
  return prompt.trimEnd()
}

export function normalizeImageSeed(value: number) {
  if (!Number.isFinite(value)) return 0
  return Math.abs(Math.trunc(value)) % (MAX_IMAGE_SEED + 1)
}
