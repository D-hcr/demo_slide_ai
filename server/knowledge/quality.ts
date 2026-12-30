/** Deterministic checks of written slide text against the passages it cites. */
import { stripCitations } from "@/lib/knowledge/shared"
import {
  isGenericFiller,
  isMeaningfulBullet,
  isRepeatedBullet,
  isSimilarTitle,
  looksEnglish,
  MAXIMUM_BULLETS,
  MINIMUM_BULLETS,
  titleMatches,
} from "@/server/ai/presentationQuality"
import type { StoredChunk } from "./repository"
import { contentStems } from "./search"

const NUMBER = /(%\s*)?(\d+(?:[.,]\d+)*)(\s*(?:%|milyon|milyar|trilyon|bin(?![a-zçğıöşü])))?/gi
const digits = (value: string) => value.replace(/[.,]/g, "")
const sourceText = (sources: StoredChunk[]) => sources.map((chunk) => `${chunk.heading ?? ""} ${chunk.content}`).join(" ")

/** A figure that is in none of the cited passages was made up. Single digits are left alone. */
export function hasUnsupportedNumber(text: string, sources: StoredChunk[]) {
  const known = new Set([...sourceText(sources).matchAll(NUMBER)].map((match) => digits(match[2])))
  return [...text.matchAll(NUMBER)].some(([, before, value, after]) =>
    (digits(value).length >= 2 || Boolean(before) || Boolean(after)) && !known.has(digits(value)))
}

/**
 * A claim that shares no word with its sources. Only judged when the sources are
 * written in Turkish: translated text cannot be compared word by word.
 */
export function isUngrounded(bullet: string, sources: StoredChunk[], turkish: boolean) {
  if (!turkish) return false
  const text = stripCitations(sourceText(sources))
  if (!/[çğışöü]/i.test(text)) return false
  const claim = contentStems(bullet)
  if (claim.length < 3) return false
  const known = new Set(contentStems(text))
  return !claim.some((stem) => known.has(stem))
}

export type SlideText = { title: string; bullets: string[] }

/** Whether a slide has anything to do with the slides around it. */
export function isConnected(slide: SlideText, around: Array<SlideText | undefined>) {
  const near = around.filter((item): item is SlideText => Boolean(item))
  if (!near.length) return true
  const known = new Set(contentStems(near.map((item) => `${item.title} ${item.bullets.join(" ")}`).join(" ")))
  return contentStems(`${slide.title} ${slide.bullets.join(" ")}`).some((stem) => known.has(stem))
}

/** Bullets worth keeping: meaningful, new to the deck and supported by the sources. */
export function usableBullets(bullets: string[], sources: StoredChunk[], earlier: SlideText[], turkish: boolean, title = "") {
  const seen = [title, ...earlier.flatMap((item) => item.bullets)].filter(Boolean)
  const kept: string[] = []
  for (const bullet of bullets) {
    if (kept.length >= MAXIMUM_BULLETS) break
    if (!isMeaningfulBullet(bullet) || isGenericFiller(bullet)) continue
    if (hasUnsupportedNumber(bullet, sources) || isUngrounded(bullet, sources, turkish)) continue
    if (turkish && looksEnglish(bullet)) continue
    if ([...seen, ...kept].some((other) => isRepeatedBullet(bullet, other))) continue
    kept.push(bullet)
  }
  return kept
}

/** What is wrong with one new slide, in words the model can act on. */
export function slideProblems(slide: SlideText & { example?: string }, sources: StoredChunk[], earlier: SlideText[], turkish: boolean) {
  const found: string[] = []
  const bullets = usableBullets(slide.bullets, sources, earlier, turkish, slide.title)
  if (!sources.length) found.push("names no source")
  if (bullets.length < MINIMUM_BULLETS) {
    found.push("needs 3 to 5 bullets that are specific, supported by the sources and not said on another slide")
  }
  if (earlier.some((other) => isSimilarTitle(other.title, slide.title))) found.push("repeats the title of another slide")
  if (!titleMatches(slide.title, [...bullets, slide.example ?? ""].join(" "))) found.push("bullets are not about the title")
  if (turkish && looksEnglish(slide.title)) found.push("title is in English")
  return found
}
