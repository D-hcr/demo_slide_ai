import type { GeneratedDeck } from "@/server/validation/schemas"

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

export function isGenericFiller(bullet: string) {
  return GENERIC_FILLER.test(bullet)
}

/** Drops filler sentences where enough real bullets remain. */
export function removeGenericFiller<T extends { bullets: string[] }>(slide: T): T {
  const bullets = slide.bullets.filter((bullet) => !isGenericFiller(bullet))
  return bullets.length >= 2 && bullets.length < slide.bullets.length ? { ...slide, bullets } : slide
}

export function analyzePresentationQuality(deck: GeneratedDeck, expectedCount?: number): PresentationQualityIssue[] {
  const issues: PresentationQualityIssue[] = []
  const indexes = deck.slides.map((_, index) => index)
  const [minimum, maximum] = expectedCount ? [expectedCount, expectedCount] : [8, 10]
  if (deck.slides.length < minimum || deck.slides.length > maximum) {
    const range = minimum === maximum ? String(minimum) : `${minimum}–${maximum}`
    issues.push({ code: "SLIDE_COUNT", message: `Presentation must contain ${range} slides.`, slideIndexes: indexes })
  }

  const duplicateTitles = duplicateIndexes(deck.slides.map((slide) => slide.title))
  if (duplicateTitles.length) {
    issues.push({ code: "DUPLICATE_TITLE", message: "Slide titles must be unique.", slideIndexes: duplicateTitles })
  }

  const duplicateContent = duplicateIndexes(deck.slides.map((slide) => slide.bullets.join(" ")))
  if (duplicateContent.length) {
    issues.push({ code: "DUPLICATE_CONTENT", message: "Slide content must not repeat.", slideIndexes: duplicateContent })
  }

  const weakContent = deck.slides.flatMap((slide, index) => {
    if (["title", "section", "quote", "questions"].includes(slide.type ?? "")) return []
    const length = slide.bullets.join(" ").length
    return slide.bullets.length < 2 || length < 55 ? [index] : []
  })
  if (weakContent.length) {
    issues.push({ code: "CONTENT_TOO_THIN", message: "Content slides need meaningful detail.", slideIndexes: weakContent })
  }

  const filler = deck.slides.flatMap((slide, index) => slide.bullets.some(isGenericFiller) ? [index] : [])
  if (filler.length) {
    issues.push({ code: "GENERIC_FILLER", message: "Replace generic placeholder sentences with concrete, topic-specific facts.", slideIndexes: filler })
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
