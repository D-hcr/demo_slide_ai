import { AiError } from "@/server/ai/errors"
import { LIMITS } from "@/server/validation/limits"

export type AiModelRole = "planner" | "composer" | "chat"

export type AiConfig = {
  apiKey: string
  model: string
  /** Per-task overrides; a missing role uses `model`. */
  models?: Partial<Record<AiModelRole, string>>
  requestTimeoutMs: number
  totalTimeoutMs: number
  maxRetries: number
  retryDelayMs: number
  maxOutputTokens: number
  maxResponseBytes: number
}

const DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b"
const LEGACY_MODEL_ALIASES: Readonly<Record<string, string>> = {
  "llama-3.1-8b-instant": DEFAULT_GROQ_MODEL,
}

function boundedInteger(value: string | undefined, fallback: number, min: number, max: number) {
  if (value === undefined || value === "") return fallback
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new AiError("AI_PROVIDER_CONFIGURATION_ERROR")
  }
  return parsed
}

export function resolveAiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  const apiKey = env.GROQ_API_KEY?.trim()
  if (!apiKey) throw new AiError("AI_PROVIDER_CONFIGURATION_ERROR")
  const configuredModel = env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL
  const model = LEGACY_MODEL_ALIASES[configuredModel] ?? configuredModel
  if (model.length > LIMITS.modelNameCharacters) throw new AiError("AI_PROVIDER_CONFIGURATION_ERROR")
  const models: Partial<Record<AiModelRole, string>> = {}
  for (const role of ["planner", "composer", "chat"] as const) {
    const value = env[`GROQ_${role.toUpperCase()}_MODEL`]?.trim()
    if (!value) continue
    if (value.length > LIMITS.modelNameCharacters) throw new AiError("AI_PROVIDER_CONFIGURATION_ERROR")
    models[role] = LEGACY_MODEL_ALIASES[value] ?? value
  }

  return {
    apiKey,
    model,
    models,
    requestTimeoutMs: boundedInteger(
      env.AI_REQUEST_TIMEOUT_MS,
      LIMITS.aiRequestTimeoutMs,
      1_000,
      120_000
    ),
    totalTimeoutMs: boundedInteger(
      env.AI_TOTAL_TIMEOUT_MS,
      LIMITS.aiTotalTimeoutMs,
      2_000,
      180_000
    ),
    maxRetries: boundedInteger(env.AI_MAX_RETRIES, LIMITS.aiMaxRetries, 0, 3),
    retryDelayMs: boundedInteger(env.AI_RETRY_DELAY_MS, LIMITS.aiRetryDelayMs, 0, 10_000),
    maxOutputTokens: boundedInteger(
      env.AI_MAX_OUTPUT_TOKENS,
      LIMITS.aiOutputTokens,
      256,
      16_384
    ),
    maxResponseBytes: boundedInteger(
      env.AI_MAX_RESPONSE_BYTES,
      LIMITS.aiResponseBytes,
      1_024,
      1024 * 1024
    ),
  }
}
