/**
 * Compare planner/composer models on one fixed request. The live part is off by
 * default because it calls Groq and costs quota:
 *
 *   RUN_AI_EVAL=1 GROQ_PLANNER_MODEL=… GROQ_COMPOSER_MODEL=… \
 *     node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/ai/evaluation.test.ts
 */
import { describe, expect, it, vi } from "vitest"
import { generateSlides } from "../../lib/groq"
import { resolveAiConfig } from "../../server/ai/config"
import { scoreDeck } from "../../server/ai/evaluation"
import type { AiProvider } from "../../server/ai/executor"
import { validBatches, validGeneratedDeck, validPlan } from "../fixtures/presentation"

const PROMPT = "Güneş enerjisi: evler için çatı paneli kurulumu"
const META = { language: "tr", audience: "Yeni başlayanlar", slideCount: "8" }

describe("model evaluation", () => {
  it("scores a sound deck above a templated one", () => {
    const sound = scoreDeck(validGeneratedDeck, 8)
    const templated = scoreDeck({
      ...validGeneratedDeck,
      slides: validGeneratedDeck.slides.map((slide) => ({ ...slide, title: "Güneş Enerjisi", bullets: ["Bu slaytta konu ele alınacak.", "Önemli"] })),
    }, 8)
    expect(sound).toMatchObject({ slides: 8, fallbackSlides: 0 })
    expect(sound.cleanShare).toBeGreaterThan(templated.cleanShare)
    expect(templated.findings).toMatchObject({ DUPLICATE_TITLE: 8 })
    expect(Object.keys(templated.findings)).toEqual(expect.arrayContaining(["GENERIC_FILLER", "EMPTY_BULLET", "REPEATED_BULLET"]))
  })

  it("takes planner, composer and chat models only from the environment", async () => {
    const fallback = resolveAiConfig({ NODE_ENV: "test", GROQ_API_KEY: "k", GROQ_MODEL: "openai/gpt-oss-20b" })
    expect(fallback.models ?? {}).toEqual({})
    const config = resolveAiConfig({
      NODE_ENV: "test", GROQ_API_KEY: "k", GROQ_MODEL: "base-model", GROQ_PLANNER_MODEL: "plan-model", GROQ_COMPOSER_MODEL: "compose-model", GROQ_CHAT_MODEL: "chat-model",
    })
    expect(config.models).toEqual({ planner: "plan-model", composer: "compose-model", chat: "chat-model" })
    const used: Array<[string | undefined, string]> = []
    const replies = [validPlan, ...validBatches].map((value) => JSON.stringify(value))
    const provider: AiProvider = {
      complete: async (request) => {
        used.push([request.aiStage, request.config.model])
        return replies.shift()!
      },
    }
    vi.spyOn(console, "info").mockImplementation(() => undefined)
    await generateSlides(PROMPT, META, { provider, config })
    expect(used).toEqual([["planner", "plan-model"], ["composer", "compose-model"], ["composer", "compose-model"], ["composer", "compose-model"]])
  })

  it.runIf(process.env.RUN_AI_EVAL === "1" && process.env.GROQ_API_KEY)("prints a live scorecard for the configured models", async () => {
    const config = resolveAiConfig()
    const started = Date.now()
    const deck = await generateSlides(PROMPT, META, { config })
    process.stdout.write(`${JSON.stringify({
      planner: config.models?.planner ?? config.model,
      composer: config.models?.composer ?? config.model,
      elapsedMs: Date.now() - started,
      ...scoreDeck(deck, 8),
    })}\n`)
    expect(deck.slides.length).toBeGreaterThan(0)
  }, 180_000)
})
