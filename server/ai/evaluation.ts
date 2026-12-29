/** A small scorecard for comparing models on the same request, using the same rules as generation. */
import type { GeneratedDeck } from "@/server/validation/schemas"
import { analyzePresentationQuality, needsBullets } from "./presentationQuality"

export type DeckScore = {
  slides: number
  /** Slides without any quality finding, as a share of all slides. */
  cleanShare: number
  averageBullets: number
  /** Slides the model could not write and the plan stood in for. */
  fallbackSlides: number
  findings: Record<string, number>
}

export function scoreDeck(deck: GeneratedDeck, expectedCount?: number): DeckScore {
  const issues = analyzePresentationQuality(deck, expectedCount)
  const flagged = new Set(issues.flatMap((issue) => issue.slideIndexes))
  const content = deck.slides.filter((slide) => needsBullets(slide.type))
  const share = (value: number, total: number) => total ? Math.round(value * 100 / total) / 100 : 0
  return {
    slides: deck.slides.length,
    cleanShare: share(deck.slides.length - flagged.size, deck.slides.length),
    averageBullets: share(content.reduce((sum, slide) => sum + slide.bullets.length, 0), content.length),
    fallbackSlides: deck.slides.filter((slide) => slide.contentSource === "plan-fallback").length,
    findings: Object.fromEntries(issues.map((issue) => [issue.code, issue.slideIndexes.length])),
  }
}
