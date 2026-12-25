import { extractDeckMeta } from "@/lib/presentation/meta"
import { LIMITS } from "@/server/validation/limits"
import type { PresentationForm } from "@/lib/api/generation"

/** Short one-line text is already a topic; only long requests are split into fields. */
const LONG = 160

const cut = (value: string, limit: number) => value.trim().slice(0, limit).trim()

/**
 * Splits a pasted request into the form's fields. Deterministic: it moves the
 * user's own words around and invents nothing. Returns null when there is
 * nothing to split.
 */
export function splitPrompt(raw: string): Partial<PresentationForm> | null {
  const text = raw.trim()
  const labelled = /(?:^|\n)\s*(?:konu|hedef\s*kitle|ton|dil|slayt\s*sayısı|görsel\s*stili|ek\s*talimat(?:lar)?)\s*:/i.test(text)
  if (!labelled && text.length <= LONG && !text.includes("\n")) return null

  const meta = extractDeckMeta(text)
  const result: Partial<PresentationForm> = {}
  const rest: string[] = []
  let topic = meta.topic ?? ""

  // Field lines are consumed; sentences that are left become the extra instructions.
  const pieces = text
    .split(/\n+|(?<=[.!?])\s+(?=[A-ZÇĞİÖŞÜ0-9])/)
    .map((piece) => piece.replace(/^\s*[-*•]\s*/, "").trim())
    .filter(Boolean)
  for (const piece of pieces) {
    const field = /^(konu|hedef\s*kitle|ton|dil|slayt\s*sayısı|görsel\s*stili|ek\s*talimat(?:lar)?)\s*:\s*(.*)$/i.exec(piece)
    if (!field) {
      rest.push(piece)
      continue
    }
    const name = field[1].toLocaleLowerCase("tr-TR")
    const value = field[2].replace(/[.;]+$/, "").trim()
    if (name.startsWith("konu")) topic = value || topic
    else if (name.startsWith("ek") && value) rest.push(field[2].trim())
    else if (name.startsWith("görsel") && value) rest.push(`Görsel stili: ${value}.`)
  }

  const count = /(\d{1,2})\s*(?:slayt|slide)|slayt\s*sayısı\s*:\s*(\d{1,2})/i.exec(text)
  const slideCount = Number(count?.[1] ?? count?.[2])
  if (slideCount >= LIMITS.generatedSlidesMinimum && slideCount <= LIMITS.generatedSlidesMaximum) {
    result.slideCount = String(slideCount)
  }
  if (/(?:^|[\s:])(?:ingilizce|english)/i.test(text.replace(/İ/g, "i"))) result.language = "en"
  if (meta.audience) result.audience = cut(meta.audience, LIMITS.audienceCharacters)
  if (meta.tone) result.tone = cut(meta.tone, LIMITS.toneCharacters)

  if (!topic) {
    topic = (rest.shift() ?? "").replace(/[.!]+$/, "")
  } else if (rest[0] && rest[0].includes(topic)) {
    // The sentence the topic was read from is not an extra instruction.
    rest.shift()
  }
  result.topic = cut(topic, LIMITS.topicCharacters)
  const instructions = cut(rest.join("\n"), LIMITS.instructionsCharacters)
  if (instructions) result.instructions = instructions
  return result.topic ? result : null
}

/** Never overwrites a field the user has already filled in. */
export function mergeSplit(form: PresentationForm, split: Partial<PresentationForm>): PresentationForm {
  const next = { ...form, topic: split.topic ?? form.topic }
  for (const key of ["audience", "tone", "slideCount", "instructions"] as const) {
    if (!form[key].trim() && split[key]) next[key] = split[key]
  }
  if (split.language) next.language = split.language
  return next
}
