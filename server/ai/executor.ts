import OpenAI from "openai"
import type { z } from "zod"
import { resolveAiConfig, type AiConfig } from "@/server/ai/config"
import { AiError } from "@/server/ai/errors"
import { logAiEvent } from "@/server/ai/logger"

export type AiMessage = {
  role: "system" | "user" | "assistant"
  content: string
}

export type AiCompletionRequest = {
  messages: AiMessage[]
  temperature: number
  signal: AbortSignal
  config: AiConfig
  requestId?: string
  aiStage?: "planner" | "composer" | "repair" | "quality-check"
  schemaVersion?: string
  attempt: number
}

export type AiProvider = {
  complete(request: AiCompletionRequest): Promise<string>
}

function retryAfterMilliseconds(headers: unknown) {
  if (!(headers instanceof Headers)) return undefined
  const millisecondsHeader = headers.get("retry-after-ms")
  const milliseconds = millisecondsHeader === null ? Number.NaN : Number(millisecondsHeader)
  if (Number.isFinite(milliseconds) && milliseconds >= 0) return milliseconds
  const secondsHeader = headers.get("retry-after")
  const seconds = secondsHeader === null ? Number.NaN : Number(secondsHeader)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000
  return undefined
}

export function classifyProviderError(error: unknown) {
  if (error instanceof AiError) return error
  if (error instanceof OpenAI.APIError) {
    const metadata = {
      upstreamStatus: error.status,
      providerCode: error.code ?? undefined,
      providerType: error.type,
      providerRequestId: error.requestID ?? undefined,
      cause: error,
    }
    if (error.status === 429) {
      return new AiError("AI_PROVIDER_RATE_LIMITED", {
        retryable: true,
        retryAfterMs: retryAfterMilliseconds(error.headers),
        ...metadata,
      })
    }
    if (error.status === 408) {
      return new AiError("AI_PROVIDER_TIMEOUT", { retryable: true, ...metadata })
    }
    if (error.status === 400 && error.code === "json_validate_failed") {
      return new AiError("AI_RESPONSE_INVALID", { retryable: true, ...metadata })
    }
    if (error.status === 401 || error.status === 403) {
      return new AiError("AI_PROVIDER_CONFIGURATION_ERROR", metadata)
    }
    if (error.status === 400 || error.status === 404 || error.status === 422) {
      return new AiError("AI_PROVIDER_REQUEST_INVALID", metadata)
    }
    if (error instanceof OpenAI.APIConnectionTimeoutError) {
      return new AiError("AI_PROVIDER_TIMEOUT", { retryable: true, ...metadata })
    }
    return new AiError("AI_PROVIDER_UNAVAILABLE", {
      retryable: error.status === undefined || error.status >= 500,
      ...metadata,
    })
  }
  return new AiError("AI_PROVIDER_UNAVAILABLE", { retryable: true, cause: error })
}

export function createGroqProvider(config: AiConfig): AiProvider {
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: "https://api.groq.com/openai/v1",
    timeout: config.requestTimeoutMs,
    maxRetries: 0,
  })

  return {
    async complete(request) {
      const startedAt = Date.now()
      try {
        const { data: response, request_id: providerRequestId } = await client.chat.completions.create(
          {
            model: request.config.model,
            temperature: request.temperature,
            max_tokens: request.config.maxOutputTokens,
            response_format: { type: "json_object" },
            messages: request.messages,
          },
          { signal: request.signal }
        ).withResponse()
        logAiEvent({
          level: "info",
          event: "provider_success",
          stage: "request",
          model: request.config.model,
          appRequestId: request.requestId,
          aiStage: request.aiStage,
          schemaVersion: request.schemaVersion,
          providerRequestId: providerRequestId ?? undefined,
          attempt: request.attempt,
          elapsedMs: Date.now() - startedAt,
          finishReason: response.choices[0]?.finish_reason ?? undefined,
          outputTokens: response.usage?.completion_tokens,
        })
        return response.choices[0]?.message?.content ?? ""
      } catch (error) {
        const classified = classifyProviderError(error)
        logAiEvent({
          level: "error",
          event: "provider_failure",
          stage: classified.code === "AI_PROVIDER_TIMEOUT" ? "timeout" : "request",
          model: request.config.model,
          appRequestId: request.requestId,
          aiStage: request.aiStage,
          schemaVersion: request.schemaVersion,
          providerRequestId: classified.providerRequestId,
          upstreamStatus: classified.upstreamStatus,
          providerCode: classified.providerCode,
          providerType: classified.providerType,
          errorCode: classified.code,
          retryable: classified.retryable,
          retryAfterMs: classified.retryAfterMs,
          attempt: request.attempt,
          elapsedMs: Date.now() - startedAt,
        })
        throw classified
      }
    },
  }
}

export function parseAiResponse<Schema extends z.ZodType>(
  content: string,
  schema: Schema,
  maxResponseBytes: number
): z.infer<Schema> {
  if (!content.trim()) throw new AiError("AI_RESPONSE_INVALID", { retryable: true })
  if (new TextEncoder().encode(content).byteLength > maxResponseBytes) {
    throw new AiError("AI_OUTPUT_LIMIT_EXCEEDED")
  }

  const trimmed = content.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  let candidate = fenced?.[1]?.trim() ?? trimmed
  if (!fenced && !candidate.startsWith("{")) {
    const start = candidate.indexOf("{")
    if (start >= 0) {
      let depth = 0
      let inString = false
      let escaped = false
      let end = -1
      for (let index = start; index < candidate.length; index += 1) {
        const character = candidate[index]
        if (inString) {
          if (escaped) escaped = false
          else if (character === "\\") escaped = true
          else if (character === '"') inString = false
          continue
        }
        if (character === '"') inString = true
        else if (character === "{") depth += 1
        else if (character === "}") {
          depth -= 1
          if (depth === 0) {
            end = index + 1
            break
          }
        }
      }
      const outside = end > start ? candidate.slice(0, start) + candidate.slice(end) : candidate
      if (end > start && !/[{}\[\]]/.test(outside)) candidate = candidate.slice(start, end)
    }
  }

  let value: unknown
  try {
    value = JSON.parse(candidate)
  } catch (error) {
    throw new AiError("AI_RESPONSE_INVALID", { retryable: true, cause: error })
  }

  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new AiError("AI_RESPONSE_INVALID", { retryable: true, cause: parsed.error })
  }
  return parsed.data
}

function wait(delayMs: number, deadline: number) {
  const remaining = deadline - Date.now()
  if (remaining <= 0) throw new AiError("AI_PROVIDER_TIMEOUT")
  return new Promise<void>((resolve) => setTimeout(resolve, Math.min(delayMs, remaining)))
}

export async function executeAiJson<Schema extends z.ZodType>(args: {
  schema: Schema
  messages: AiMessage[]
  temperature: number
  provider?: AiProvider
  config?: AiConfig
  requestId?: string
  maxOutputTokens?: number
  aiStage?: AiCompletionRequest["aiStage"]
  schemaVersion?: string
}): Promise<z.infer<Schema>> {
  const resolvedConfig = args.config ?? resolveAiConfig()
  const config = args.maxOutputTokens
    ? { ...resolvedConfig, maxOutputTokens: Math.min(resolvedConfig.maxOutputTokens, args.maxOutputTokens) }
    : resolvedConfig
  const provider = args.provider ?? createGroqProvider(config)
  const deadline = Date.now() + config.totalTimeoutMs
  let messages = args.messages
  let lastError: AiError | null = null

  for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new AiError("AI_PROVIDER_TIMEOUT")
    const controller = new AbortController()
    let timeoutId: ReturnType<typeof setTimeout> | undefined

    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort()
          reject(new AiError("AI_PROVIDER_TIMEOUT", { retryable: true }))
        }, Math.min(config.requestTimeoutMs, remaining))
      })
      const content = await Promise.race([
        provider.complete({
          messages,
          temperature: args.temperature,
          signal: controller.signal,
          config,
          requestId: args.requestId,
          aiStage: args.aiStage,
          schemaVersion: args.schemaVersion,
          attempt,
        }),
        timeout,
      ])
      return parseAiResponse(content, args.schema, config.maxResponseBytes)
    } catch (error) {
      const classified = controller.signal.aborted
        ? new AiError("AI_PROVIDER_TIMEOUT", { retryable: true, cause: error })
        : classifyProviderError(error)
      lastError = classified

      if (classified.code === "AI_RESPONSE_INVALID" || classified.code === "AI_OUTPUT_LIMIT_EXCEEDED") {
        logAiEvent({
          level: "warn",
          event: "response_invalid",
          stage: "response_validation",
          model: config.model,
          appRequestId: args.requestId,
          aiStage: args.aiStage,
          schemaVersion: args.schemaVersion,
          errorCode: classified.code,
          attempt,
          retryable: classified.retryable,
        })
      } else if (controller.signal.aborted) {
        logAiEvent({
          level: "error",
          event: "provider_failure",
          stage: "timeout",
          model: config.model,
          appRequestId: args.requestId,
          aiStage: args.aiStage,
          schemaVersion: args.schemaVersion,
          errorCode: classified.code,
          attempt,
          retryable: classified.retryable,
        })
      }

      const retryLimit = classified.code === "AI_RESPONSE_INVALID"
        ? Math.min(config.maxRetries, 1)
        : config.maxRetries
      if (!classified.retryable || attempt >= retryLimit) throw classified
      logAiEvent({
        level: "warn",
        event: "retry_scheduled",
        stage: classified.code === "AI_RESPONSE_INVALID" ? "response_validation" : "request",
        model: config.model,
        appRequestId: args.requestId,
        aiStage: args.aiStage,
        schemaVersion: args.schemaVersion,
        providerRequestId: classified.providerRequestId,
        upstreamStatus: classified.upstreamStatus,
        providerCode: classified.providerCode,
        providerType: classified.providerType,
        errorCode: classified.code,
        attempt,
        retryable: true,
        retryAfterMs: classified.retryAfterMs ?? config.retryDelayMs,
      })
      if (classified.code === "AI_RESPONSE_INVALID" || classified.code === "AI_OUTPUT_LIMIT_EXCEEDED") {
        messages = [
          ...args.messages,
          {
            role: "system",
            content: "The previous response was invalid. Return one complete JSON object matching the requested schema. Do not add markdown or explanations.",
          },
        ]
      }
      await wait(classified.retryAfterMs ?? config.retryDelayMs, deadline)
    } finally {
      if (timeoutId) clearTimeout(timeoutId)
    }
  }

  throw lastError ?? new AiError("AI_PROVIDER_UNAVAILABLE")
}
