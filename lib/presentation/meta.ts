import { LIMITS } from "@/server/validation/limits"
import type { DeckMeta } from "@/server/validation/schemas"

/**
 * Reads topic, audience and tone out of a free-text creation request. Deterministic on purpose:
 * only what the user wrote is recorded, nothing is invented.
 */

const LABEL = /(?:^|(?<=[\s.,;(]))(konu(?:su)?|hedef\s*kitle(?:si)?|ton(?:u)?|dil|slayt\s*sayısı)\s*[:=]\s*/gi

const AUDIENCE_NOUN = "(?:başlayanlar|yeni başlayan(?:lar)?|öğrenciler|öğrencileri|yöneticiler|yöneticileri|çalışanlar|geliştiriciler|yatırımcılar|öğretmenler|müşteriler|çocuklar|uzmanlar|ebeveynler|girişimciler)"

function clean(value: string, limit: number) {
  return value
    .replace(/^[\s"'“”«»:-]+|[\s"'“”«».,;:!-]+$/g, "")
    .slice(0, limit)
    .trim()
}

/** Turkish lower-casing that keeps every character at its original position. */
function lower(value: string) {
  return value.replace(/İ/g, "i").replace(/I/g, "ı").toLowerCase()
}

function labelled(text: string) {
  const found: Partial<Record<"topic" | "audience" | "tone", string>> = {}
  const labels = [...lower(text).matchAll(LABEL)]
  labels.forEach((match, index) => {
    const start = match.index + match[0].length
    const end = labels[index + 1]?.index ?? text.length
    // A value ends at the next label or sentence; "Node.js" keeps its dot.
    const value = text.slice(start, end).split(/[;\n]|[.!?](?=\s|$)/)[0]
    const name = match[1]
    const key = name.startsWith("konu") ? "topic" : name.startsWith("hedef") ? "audience" : name.startsWith("ton") ? "tone" : null
    if (key && value) found[key] ??= value
  })
  return found
}

function phrase(text: string, pattern: RegExp) {
  const match = pattern.exec(lower(text))
  if (!match?.[1]) return undefined
  const start = match.index + match[0].indexOf(match[1])
  return text.slice(start, start + match[1].length)
}

export function extractDeckMeta(text: string): DeckMeta {
  const found = labelled(text)
  const audience = found.audience
    ?? phrase(text, new RegExp(`((?:[a-zçğıöşü0-9-]+ ){0,2}?${AUDIENCE_NOUN})(?:a|e)? (?:için|yönelik)`))
  const tone = found.tone
    ?? phrase(text, /(?:^|[\s,])((?:[a-zçğıöşü]+ ve )?[a-zçğıöşü]+) (?:bir )?(?:ton(?:da|la| ile| kullan)|dille|dil ile|üslup(?:la| ile))/)
  const topic = found.topic
    ?? phrase(text, /^\s*(.+?) (?:hakkında|üzerine|konulu)(?= |$)/)

  const meta: DeckMeta = {}
  const values = [
    ["topic", topic, LIMITS.topicCharacters],
    ["audience", audience, LIMITS.audienceCharacters],
    ["tone", tone, LIMITS.toneCharacters],
  ] as const
  for (const [key, value, limit] of values) {
    const cleaned = value ? clean(value, limit) : ""
    if (cleaned) meta[key] = cleaned
  }
  return meta
}

/** Language name used inside AI prompts; decks without a stored choice stay Turkish. */
export function languageName(meta?: DeckMeta) {
  return meta?.language === "en" ? "English" : "Turkish"
}

/** The slide count the user asked for, when it was stored with the deck. */
export function requestedSlideCount(meta?: DeckMeta) {
  const count = Number(meta?.slideCount)
  return Number.isInteger(count) && count >= LIMITS.generatedSlidesMinimum && count <= LIMITS.generatedSlidesMaximum
    ? count
    : undefined
}
