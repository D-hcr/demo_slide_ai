import type { GeneratedDeck } from "@/server/validation/schemas"
import { contentStems } from "@/server/knowledge/search"

export type PresentationQualityIssue = {
  code: string
  message: string
  slideIndexes: number[]
}

function normalizedText(value: string) {
  return value.toLocaleLowerCase("tr-TR").replace(/[^a-z0-9çğıöşü]+/gi, " ").trim()
}

function duplicateIndexes(values: string[]) {
  const first = new Map<string, number>()
  const duplicates = new Set<number>()
  values.forEach((value, index) => {
    const normalized = normalizedText(value)
    if (!normalized) return
    const previous = first.get(normalized)
    if (previous === undefined) first.set(normalized, index)
    else {
      duplicates.add(previous)
      duplicates.add(index)
    }
  })
  return [...duplicates]
}

const GENERIC_FILLER = /(temel mesajı netleştir|öne çıkan bilgi|uygulanabilir çıkarım|düşünme noktası|içerik akışını|buraya (yazın|ekleyin)|lorem ipsum|bu bölümde .{0,60}(ele alınacak|incelenecek)|hakkında genel bilgi)/i
// Sentences that talk about the slide instead of the subject.
const META_SENTENCE = /^\s*(?:bu (?:slayt|bölüm|sunum|kısım)(?:ta|da|te|de)?(?![a-zçğıöşü])|in this (?:slide|section))|(?:önemli bir konudur|büyük önem taşımaktadır|birçok faydası vardır)\.?\s*$/i

export function isGenericFiller(bullet: string) {
  const text = bullet.toLocaleLowerCase("tr-TR")
  return GENERIC_FILLER.test(text) || META_SENTENCE.test(text)
}

export const MINIMUM_BULLETS = 3
export const MAXIMUM_BULLETS = 5
/** Openings, quotes and question slides are allowed to carry less text. */
const SHORT_TYPES = new Set(["title", "section", "quote", "questions"])
export const needsBullets = (type: string | undefined) => !SHORT_TYPES.has(type ?? "")

export function isMeaningfulBullet(bullet: string) {
  const letters = bullet.replace(/[^\p{L}]/gu, "").length
  return letters >= 8 && (bullet.trim().split(/\s+/).length >= 3 || bullet.trim().length >= 20)
}

function similarity(left: string, right: string) {
  const a = new Set(contentStems(left))
  const b = new Set(contentStems(right))
  let shared = 0
  for (const word of a) shared += Number(b.has(word))
  return { ratio: shared / (a.size + b.size - shared || 1), words: Math.min(a.size, b.size) }
}

export function isSimilarTitle(left: string, right: string) {
  if (normalizedText(left) === normalizedText(right)) return true
  const { ratio, words } = similarity(left, right)
  return words >= 2 && ratio >= 0.75
}

export function isRepeatedBullet(left: string, right: string) {
  if (normalizedText(left) === normalizedText(right)) return true
  const { ratio, words } = similarity(left, right)
  return words >= 3 && ratio >= 0.8
}

const ENGLISH_WORDS = new Set("the and of to is are for with in on this that be can your our how what why".split(" "))

/** English left in a Turkish deck. A term in parentheses is how one is meant to appear. */
export function looksEnglish(value: string) {
  const text = value.replace(/\([^)]*\)/g, " ")
  if (/[çğıöşü]/i.test(text)) return false
  return text.toLowerCase().split(/[^a-z]+/).filter((word) => ENGLISH_WORDS.has(word)).length >= 2
}

const GENERIC_TITLE = /^(?:özet|sonuç|sonraki|giriş|gündem|genel|sorular|kapanış|değerlendirme|önemli|ana |neden |nasıl |rotamız)/

/** Whether the text under a title is about what the title announces. */
export function titleMatches(title: string, body: string) {
  if (GENERIC_TITLE.test(title.toLocaleLowerCase("tr-TR"))) return true
  const words = contentStems(title)
  if (!words.length) return true
  const found = new Set(contentStems(body))
  return words.some((word) => found.has(word))
}

/** Drops filler sentences where enough real bullets remain. */
export function removeGenericFiller<T extends { bullets: string[] }>(slide: T): T {
  const bullets = slide.bullets.filter((bullet) => !isGenericFiller(bullet))
  return bullets.length >= 2 && bullets.length < slide.bullets.length ? { ...slide, bullets } : slide
}

type SettleSlide = { title: string; type?: string; bullets: string[] }

/**
 * Last, deterministic pass over one slide, after any repair: weak and repeated
 * bullets go, at most five stay, and a content slide that is left short is filled
 * from `fallback` (its own plan and sources, never stock sentences).
 */
export function settleSlide<T extends SettleSlide>(
  slide: T,
  earlier: SettleSlide[],
  fallback: { bullets?: string[]; title?: string } = {},
): T {
  const seen = earlier.flatMap((item) => item.bullets)
  const usable = (bullet: string, chosen: string[]) =>
    isMeaningfulBullet(bullet) && !isGenericFiller(bullet) && !isRepeatedBullet(bullet, slide.title)
    && ![...seen, ...chosen].some((other) => isRepeatedBullet(bullet, other))
  const bullets: string[] = []
  for (const bullet of slide.bullets) if (bullets.length < MAXIMUM_BULLETS && usable(bullet, bullets)) bullets.push(bullet)
  if (needsBullets(slide.type)) {
    for (const bullet of fallback.bullets ?? []) {
      if (bullets.length >= MINIMUM_BULLETS) break
      if (usable(bullet, bullets)) bullets.push(bullet)
    }
  }
  const taken = (title: string) => earlier.some((item) => isSimilarTitle(item.title, title))
  const title = !taken(slide.title)
    ? slide.title
    : fallback.title && !taken(fallback.title) ? fallback.title : `${slide.title} (devam)`
  // A slide is never emptied: weak text is better than none, and it stays editable.
  return { ...slide, title, bullets: bullets.length || !slide.bullets.length ? bullets : slide.bullets.slice(0, MAXIMUM_BULLETS) }
}

export function analyzePresentationQuality(deck: GeneratedDeck, expectedCount?: number): PresentationQualityIssue[] {
  const issues: PresentationQualityIssue[] = []
  const indexes = deck.slides.map((_, index) => index)
  const [minimum, maximum] = expectedCount ? [expectedCount, expectedCount] : [8, 10]
  if (deck.slides.length < minimum || deck.slides.length > maximum) {
    const range = minimum === maximum ? String(minimum) : `${minimum}–${maximum}`
    issues.push({ code: "SLIDE_COUNT", message: `Presentation must contain ${range} slides.`, slideIndexes: indexes })
  }

  const duplicateTitles = deck.slides.flatMap((slide, index) =>
    deck.slides.some((other, position) => position !== index && isSimilarTitle(slide.title, other.title)) ? [index] : [])
  if (duplicateTitles.length) {
    issues.push({ code: "DUPLICATE_TITLE", message: "Slide titles must be unique.", slideIndexes: duplicateTitles })
  }

  const duplicateContent = duplicateIndexes(deck.slides.map((slide) => slide.bullets.join(" ")))
  if (duplicateContent.length) {
    issues.push({ code: "DUPLICATE_CONTENT", message: "Slide content must not repeat.", slideIndexes: duplicateContent })
  }

  const weakContent = deck.slides.flatMap((slide, index) => {
    if (!needsBullets(slide.type)) return []
    const length = slide.bullets.join(" ").length
    return slide.bullets.length < MINIMUM_BULLETS || slide.bullets.length > MAXIMUM_BULLETS || length < 55 ? [index] : []
  })
  if (weakContent.length) {
    issues.push({ code: "CONTENT_TOO_THIN", message: "Content slides need meaningful detail.", slideIndexes: weakContent })
  }

  const filler = deck.slides.flatMap((slide, index) => slide.bullets.some(isGenericFiller) ? [index] : [])
  if (filler.length) {
    issues.push({ code: "GENERIC_FILLER", message: "Replace generic placeholder sentences with concrete, topic-specific facts.", slideIndexes: filler })
  }

  const empty = deck.slides.flatMap((slide, index) =>
    needsBullets(slide.type) && slide.bullets.some((bullet) => !isMeaningfulBullet(bullet)) ? [index] : [])
  if (empty.length) {
    issues.push({ code: "EMPTY_BULLET", message: "Every bullet must be a complete, meaningful statement.", slideIndexes: empty })
  }

  // Only the later of two slides is rewritten.
  const repeated = deck.slides.flatMap((slide, index) => slide.bullets.some((bullet) =>
    deck.slides.slice(0, index).some((other) => other.bullets.some((text) => isRepeatedBullet(bullet, text)))) ? [index] : [])
  if (repeated.length) {
    issues.push({ code: "REPEATED_BULLET", message: "Do not repeat a bullet of an earlier slide.", slideIndexes: repeated })
  }

  const mismatched = deck.slides.flatMap((slide, index) =>
    needsBullets(slide.type) && !titleMatches(slide.title, [...slide.bullets, slide.notes ?? ""].join(" ")) ? [index] : [])
  if (mismatched.length) {
    issues.push({ code: "TITLE_MISMATCH", message: "The bullets must be about what the title announces.", slideIndexes: mismatched })
  }

  if (deck.language === "tr") {
    const english = deck.slides.flatMap((slide, index) => [slide.title, ...slide.bullets].some(looksEnglish) ? [index] : [])
    if (english.length) {
      issues.push({ code: "ENGLISH_TEXT", message: "Write titles and bullets in Turkish.", slideIndexes: english })
    }
  }

  const overflowRisk = deck.slides.flatMap((slide, index) => {
    const tooLong = slide.title.length > 80 || slide.bullets.some((bullet) => bullet.length > 180)
      || slide.bullets.join(" ").length > 750
    return tooLong ? [index] : []
  })
  if (overflowRisk.length) {
    issues.push({ code: "OVERFLOW_RISK", message: "Text must fit a 16:9 slide at readable sizes.", slideIndexes: overflowRisk })
  }

  const duplicatePrompts = duplicateIndexes(deck.slides.map((slide) => slide.imagePrompt))
  const missingPrompts = deck.slides.flatMap((slide, index) => slide.imagePrompt.trim().length < 40 ? [index] : [])
  const promptProblems = [...new Set([...duplicatePrompts, ...missingPrompts])]
  if (promptProblems.length) {
    issues.push({ code: "VISUAL_PROMPT", message: "Each slide needs a distinct, detailed visual prompt.", slideIndexes: promptProblems })
  }

  const layouts = deck.slides.map((slide) => slide.layout ?? "text-image")
  const insufficientVariety = new Set(layouts).size < Math.min(4, deck.slides.length)
  const repeatedRuns = layouts.flatMap((layout, index) =>
    index >= 2 && layout === layouts[index - 1] && layout === layouts[index - 2]
      ? [index - 2, index - 1, index]
      : []
  )
  if (insufficientVariety || repeatedRuns.length) {
    issues.push({
      code: "LAYOUT_VARIETY",
      message: "Use at least four layouts and never repeat one more than twice.",
      slideIndexes: insufficientVariety ? indexes : [...new Set(repeatedRuns)],
    })
  }

  if (deck.slides[0]?.type !== "title") {
    issues.push({ code: "OPENING", message: "The first slide must establish the presentation.", slideIndexes: [0] })
  }
  const lastIndex = deck.slides.length - 1
  if (lastIndex >= 0 && !["summary", "questions"].includes(deck.slides[lastIndex]?.type ?? "")) {
    issues.push({ code: "CLOSING", message: "The final slide must conclude the narrative.", slideIndexes: [lastIndex] })
  }
  return issues
}

export function problematicSlideIndexes(issues: PresentationQualityIssue[]) {
  return [...new Set(issues.flatMap((issue) => issue.slideIndexes))].sort((a, b) => a - b)
}
