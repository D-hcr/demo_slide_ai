import OpenAI from "openai"
import type { z } from "zod"
import { resolveAiConfig, type AiConfig, type AiModelRole } from "@/server/ai/config"
import { AiError, type AiPlanEntry, type AiValidationIssue } from "@/server/ai/errors"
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
  batchIndex?: number
  structuredOutput?: { name: string; schema: Record<string, unknown> }
}

export type AiProvider = {
  complete(request: AiCompletionRequest): Promise<string>
}

function boundedMilliseconds(value: number) {
  return Number.isFinite(value) && value >= 0 ? Math.min(Math.round(value), 60 * 60 * 1_000) : undefined
}

type ProviderApiError = InstanceType<typeof OpenAI.APIError>

function retryAfterBodyMilliseconds(error: ProviderApiError) {
  const possibleBody = [
    error.message,
    JSON.stringify((error as unknown as { error?: unknown }).error ?? ""),
  ].join(" ")
  const milliseconds = possibleBody.match(/"retry[_-]?after[_-]?ms"\s*:\s*([0-9]+(?:\.[0-9]+)?)/i)
  if (milliseconds) return boundedMilliseconds(Number(milliseconds[1]))
  const seconds = possibleBody.match(/"retry[_-]?after(?:[_-]?seconds)?"\s*:\s*([0-9]+(?:\.[0-9]+)?)/i)
  if (seconds) return boundedMilliseconds(Number(seconds[1]) * 1_000)
  return undefined
}

export function retryAfterMilliseconds(headers: unknown, error?: ProviderApiError) {
  if (headers instanceof Headers) {
    const millisecondsHeader = headers.get("retry-after-ms")
    const milliseconds = millisecondsHeader === null ? undefined : boundedMilliseconds(Number(millisecondsHeader))
    if (milliseconds !== undefined) return milliseconds
    const retryAfter = headers.get("retry-after")
    if (retryAfter) {
      const seconds = boundedMilliseconds(Number(retryAfter) * 1_000)
      if (seconds !== undefined) return seconds
      const date = Date.parse(retryAfter)
      if (Number.isFinite(date)) return boundedMilliseconds(Math.max(0, date - Date.now()))
    }
  }
  return error ? retryAfterBodyMilliseconds(error) : undefined
}

let providerSlots = 0
const providerWaiters: Array<{
  resolve: () => void
  cancelled: boolean
}> = []
let providerRateLimitUntil = 0

export function currentProviderRateLimitMs() {
  return Math.max(0, providerRateLimitUntil - Date.now())
}

function noteProviderRateLimit(retryAfterMs: number | undefined) {
  const delay = retryAfterMs ?? 1_000
  providerRateLimitUntil = Math.max(providerRateLimitUntil, Date.now() + delay)
}

async function acquireProviderSlot(deadline: number) {
  if (Date.now() >= deadline) throw new AiError("AI_PROVIDER_TIMEOUT")
  if (providerSlots === 0) {
    providerSlots = 1
    return () => {
      providerSlots = 0
      while (providerWaiters.length) {
        const waiter = providerWaiters.shift()!
        if (!waiter.cancelled) {
          providerSlots = 1
          waiter.resolve()
          break
        }
      }
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let settled = false
  const waiter = { resolve: () => undefined, cancelled: false }
  const queued = new Promise<void>((resolve, reject) => {
    waiter.resolve = () => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve()
    }
    timer = setTimeout(() => {
      if (settled) return
      settled = true
      waiter.cancelled = true
      reject(new AiError("AI_PROVIDER_TIMEOUT", { retryable: true }))
    }, Math.max(1, Math.min(2_147_483_647, deadline - Date.now())))
  })
  providerWaiters.push(waiter)
  await queued
  return () => {
    providerSlots = 0
    while (providerWaiters.length) {
      const next = providerWaiters.shift()!
      if (!next.cancelled) {
        providerSlots = 1
        next.resolve()
        break
      }
    }
  }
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
        retryAfterMs: retryAfterMilliseconds(error.headers, error),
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
      const format = request.structuredOutput
      const supportsStrict = /^openai\/gpt-oss-(20b|120b)$/.test(request.config.model)
      try {
        const release = await acquireProviderSlot(Date.now() + request.config.requestTimeoutMs)
        let response: OpenAI.Chat.Completions.ChatCompletion
        let providerRequestId: string | undefined
        try {
          const result = await client.chat.completions.create(
            {
              model: request.config.model,
              temperature: request.temperature,
              max_tokens: request.config.maxOutputTokens,
              ...(supportsStrict ? { reasoning_effort: "low" as const } : {}),
              response_format: format && supportsStrict
                ? { type: "json_schema", json_schema: { ...format, strict: true } }
                : { type: "json_object" },
              messages: request.messages,
            },
            { signal: request.signal }
          ).withResponse()
          response = result.data
          providerRequestId = result.request_id ?? undefined
        } finally {
          release()
        }
        const finishReason = response.choices[0]?.finish_reason ?? undefined
        if (finishReason === "length") {
          logAiEvent({
            level: "warn",
            event: "provider_failure",
            stage: "response_validation",
            model: request.config.model,
            appRequestId: request.requestId,
            aiStage: request.aiStage,
            schemaVersion: request.schemaVersion,
            providerRequestId: providerRequestId ?? undefined,
            upstreamStatus: 200,
            providerCode: "length",
            errorCode: "AI_RESPONSE_INVALID",
            retryable: true,
            batchIndex: request.batchIndex,
            attempt: request.attempt,
            elapsedMs: Date.now() - startedAt,
            finishReason,
            outputTokens: response.usage?.completion_tokens,
          })
          throw new AiError("AI_RESPONSE_INVALID", {
            retryable: true,
            upstreamStatus: 200,
            providerRequestId: providerRequestId ?? undefined,
          })
        }
        return response.choices[0]?.message?.content ?? ""
      } catch (error) {
        const classified = classifyProviderError(error)
        if (classified.code === "AI_PROVIDER_RATE_LIMITED") noteProviderRateLimit(classified.retryAfterMs)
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
          batchIndex: request.batchIndex,
          attempt: request.attempt,
          elapsedMs: Date.now() - startedAt,
        })
        throw classified
      }
    },
  }
}

function summarizeReceivedPlan(value: unknown): AiPlanEntry[] | undefined {
  if (typeof value !== "object" || value === null || !Array.isArray((value as { slides?: unknown }).slides)) {
    return undefined
  }
  return (value as { slides: unknown[] }).slides.slice(0, 10).map((entry) => {
    if (typeof entry !== "object" || entry === null) return {}
    const record = entry as { index?: unknown; slide?: unknown }
    const slide = typeof record.slide === "object" && record.slide !== null
      ? record.slide as { type?: unknown; layout?: unknown }
      : {}
    return {
      ...(typeof record.index === "number" ? { index: record.index } : {}),
      ...(typeof slide.type === "string" ? { type: slide.type } : {}),
      ...(typeof slide.layout === "string" ? { layout: slide.layout } : {}),
    }
  })
}

function summarizeValidationIssues(issues: z.ZodIssue[]): AiValidationIssue[] {
  return issues.slice(0, 20).map((issue) => ({
    path: issue.path.length ? issue.path.join(".") : "response",
    code: issue.code,
    message: issue.message.slice(0, 160),
  }))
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
  if (!fenced && (!candidate.startsWith("{") || !candidate.endsWith("}"))) {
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
      if (end > start && !/[{}\[\]`]/.test(outside)) candidate = candidate.slice(start, end)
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
    throw new AiError("AI_RESPONSE_INVALID", {
      retryable: true,
      cause: parsed.error,
      validationIssues: summarizeValidationIssues(parsed.error.issues),
      receivedPlan: summarizeReceivedPlan(value),
    })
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
  structuredOutput?: AiCompletionRequest["structuredOutput"]
  deadline?: number
  maxInvalidRetries?: 0 | 1
  batchIndex?: number
  expectedPlan?: AiPlanEntry[]
  /** Which configured model to use; defaults to the planner or composer model by stage. */
  modelRole?: AiModelRole
  promptType?: string
  retrievedChunkCount?: number
  sourceCount?: number
}): Promise<z.infer<Schema>> {
  const baseConfig = args.config ?? resolveAiConfig()
  const role = args.modelRole ?? (args.aiStage === "planner" ? "planner" : "composer")
  const resolvedConfig = { ...baseConfig, model: baseConfig.models?.[role] ?? baseConfig.model }
  const facts = {
    promptType: args.promptType,
    retrievedChunkCount: args.retrievedChunkCount,
    sourceCount: args.sourceCount,
  }
  const config = args.maxOutputTokens
    ? { ...resolvedConfig, maxOutputTokens: Math.min(resolvedConfig.maxOutputTokens, args.maxOutputTokens) }
    : resolvedConfig
  const provider = args.provider ?? createGroqProvider(config)
  const deadline = Math.min(args.deadline ?? Infinity, Date.now() + config.totalTimeoutMs)
  let messages = args.messages
  let lastError: AiError | null = null

  const cooldown = currentProviderRateLimitMs()
  if (cooldown > 0) {
    throw new AiError("AI_PROVIDER_RATE_LIMITED", { retryable: true, retryAfterMs: cooldown })
  }

  for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new AiError("AI_PROVIDER_TIMEOUT")
    const controller = new AbortController()
    let timeoutId: ReturnType<typeof setTimeout> | undefined

    const attemptStartedAt = Date.now()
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
          batchIndex: args.batchIndex,
          structuredOutput: args.structuredOutput,
        }),
        timeout,
      ])
      const parsed = parseAiResponse(content, args.schema, config.maxResponseBytes)
      providerRateLimitUntil = 0
      logAiEvent({
        level: "info",
        event: "provider_success",
        stage: "response_validation",
        model: config.model,
        appRequestId: args.requestId,
        aiStage: args.aiStage,
        schemaVersion: args.schemaVersion,
        attempt,
        batchIndex: args.batchIndex,
        elapsedMs: Date.now() - attemptStartedAt,
        validationResult: "valid",
        ...facts,
      })
      return parsed
    } catch (error) {
      const classified = controller.signal.aborted
        ? new AiError("AI_PROVIDER_TIMEOUT", { retryable: true, cause: error })
        : classifyProviderError(error)
      lastError = classified

      if (classified.code === "AI_PROVIDER_RATE_LIMITED") noteProviderRateLimit(classified.retryAfterMs)

      if (classified.code === "AI_RESPONSE_INVALID" || classified.code === "AI_OUTPUT_LIMIT_EXCEEDED") {
        logAiEvent({
          level: "warn",
          event: "response_invalid",
          stage: "response_validation",
          validationResult: "invalid",
          elapsedMs: Date.now() - attemptStartedAt,
          ...facts,
          model: config.model,
          appRequestId: args.requestId,
          aiStage: args.aiStage,
          schemaVersion: args.schemaVersion,
          errorCode: classified.code,
          attempt,
          batchIndex: args.batchIndex,
          retryable: classified.retryable,
          issueCount: classified.validationIssues?.length,
          firstIssuePath: classified.validationIssues?.[0]?.path,
          firstIssueCode: classified.validationIssues?.[0]?.code,
          firstIssueMessage: classified.validationIssues?.[0]?.message,
          expectedPlan: args.expectedPlan,
          receivedPlan: classified.receivedPlan,
        })
      } else if (controller.signal.aborted) {
        logAiEvent({
          level: "error",
          event: "provider_failure",
          stage: "timeout",
          elapsedMs: Date.now() - attemptStartedAt,
          ...facts,
          model: config.model,
          appRequestId: args.requestId,
          aiStage: args.aiStage,
          schemaVersion: args.schemaVersion,
          errorCode: classified.code,
          attempt,
          batchIndex: args.batchIndex,
          retryable: classified.retryable,
        })
      }

      const retryLimit = classified.code === "AI_RESPONSE_INVALID"
        ? Math.min(config.maxRetries, args.maxInvalidRetries ?? 1)
        : config.maxRetries
      if (!classified.retryable || attempt >= retryLimit) throw classified
      const delay = classified.retryAfterMs ?? (config.retryDelayMs === 0
        ? 0
        : Math.min(30_000, Math.max(250, config.retryDelayMs) * 2 ** attempt))
      logAiEvent({
        level: "warn",
        event: "retry_scheduled",
        ...facts,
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
        retryAfterMs: delay,
        batchIndex: args.batchIndex,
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
      if (delay >= deadline - Date.now()) throw classified
      await wait(delay, deadline)
    } finally {
      if (timeoutId) clearTimeout(timeoutId)
    }
  }

  throw lastError ?? new AiError("AI_PROVIDER_UNAVAILABLE")
}
