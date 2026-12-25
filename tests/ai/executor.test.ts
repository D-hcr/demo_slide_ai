import { describe, expect, it, vi } from "vitest"
import OpenAI from "openai"
import { z } from "zod"
import {
  classifyProviderError,
  executeAiJson,
  parseAiResponse,
  type AiProvider,
} from "../../server/ai/executor"
import type { AiConfig } from "../../server/ai/config"
import { AiError } from "../../server/ai/errors"
import { resolveAiConfig } from "../../server/ai/config"

const schema = z.object({ value: z.string() }).strict()
const config: AiConfig = {
  apiKey: "test-key",
  model: "test-model",
  requestTimeoutMs: 20,
  totalTimeoutMs: 100,
  maxRetries: 1,
  retryDelayMs: 0,
  maxOutputTokens: 100,
  maxResponseBytes: 64,
}

function providerFrom(...steps: Array<string | Error>): AiProvider {
  let index = 0
  return {
    complete: vi.fn(async () => {
      const step = steps[Math.min(index, steps.length - 1)]
      index += 1
      if (step instanceof Error) throw step
      return step
    }),
  }
}

function execute(provider: AiProvider, overrides: Partial<AiConfig> = {}) {
  return executeAiJson({
    schema,
    messages: [{ role: "user", content: "test" }],
    temperature: 0,
    provider,
    config: { ...config, ...overrides },
  })
}

function apiError(status: number, type: string, code: string) {
  return new OpenAI.APIError(
    status,
    { type, code, message: "safe test error" },
    "safe test error",
    new Headers({ "x-request-id": "provider-request", "retry-after": "1" })
  )
}

describe("bounded AI execution", () => {
  it("fails lazily and safely when provider configuration is missing", () => {
    expect(() => resolveAiConfig({} as NodeJS.ProcessEnv)).toThrowError(
      expect.objectContaining({ code: "AI_PROVIDER_CONFIGURATION_ERROR" })
    )
  })

  it("maps the retired default model to the catalog-verified model", () => {
    expect(resolveAiConfig({
      ...process.env,
      GROQ_API_KEY: "test-key",
      GROQ_MODEL: "llama-3.1-8b-instant",
    }).model).toBe("openai/gpt-oss-20b")
  })

  it("validates configurable AI response limits", () => {
    expect(resolveAiConfig({
      ...process.env,
      GROQ_API_KEY: "test-key",
      AI_MAX_RESPONSE_BYTES: "4096",
    }).maxResponseBytes).toBe(4096)
    expect(() => resolveAiConfig({
      ...process.env,
      GROQ_API_KEY: "test-key",
      AI_MAX_RESPONSE_BYTES: "10",
    })).toThrowError(expect.objectContaining({ code: "AI_PROVIDER_CONFIGURATION_ERROR" }))
  })

  it("caps output tokens per task without increasing the configured ceiling", async () => {
    const provider: AiProvider = {
      complete: vi.fn(async ({ config: requestConfig }) => JSON.stringify({ value: String(requestConfig.maxOutputTokens) })),
    }
    await expect(executeAiJson({
      schema,
      messages: [{ role: "user", content: "test" }],
      temperature: 0,
      provider,
      config: { ...config, maxOutputTokens: 4_096 },
      maxOutputTokens: 1_200,
    })).resolves.toEqual({ value: "1200" })
  })

  it("accepts valid JSON", async () => {
    await expect(execute(providerFrom('{"value":"ok"}'))).resolves.toEqual({ value: "ok" })
  })

  it.each(['```json\n{"value":"ok"}\n```', 'Result:\n{"value":"ok"}\nDone.', '{"value":"ok"}\nDone.'])(
    "unwraps one complete JSON object", (response) => {
      expect(parseAiResponse(response, schema, 256)).toEqual({ value: "ok" })
    },
  )

  it.each(['Result: [{"value":"ok"}]', 'Result: {"value":"x"} {"value":"y"}'])(
    "rejects ambiguous wrapped output", (response) => {
      expect(() => parseAiResponse(response, schema, 256)).toThrow("AI_RESPONSE_INVALID")
    },
  )

  it("retries json_validate_failed just once even when transport allows more retries", async () => {
    const provider = providerFrom(apiError(400, "invalid_request_error", "json_validate_failed"))
    await expect(execute(provider, { maxRetries: 3 })).rejects.toMatchObject({
      code: "AI_RESPONSE_INVALID", upstreamStatus: 400, retryable: true,
      safeMessage: "AI response could not be validated. Please retry.",
    })
    expect(provider.complete).toHaveBeenCalledTimes(2)
  })

  it.each([
    ["malformed JSON", "not-json", "AI_RESPONSE_INVALID"],
    ["empty response", "", "AI_RESPONSE_INVALID"],
    ["invalid schema", '{"wrong":true}', "AI_RESPONSE_INVALID"],
    ["unexpected fields", '{"value":"ok","ownerId":"x"}', "AI_RESPONSE_INVALID"],
    ["truncated JSON", '{"value":"cut', "AI_RESPONSE_INVALID"],
  ])("classifies %s", async (_name, response, code) => {
    await expect(execute(providerFrom(response), { maxRetries: 0 })).rejects.toMatchObject({ code })
  })

  it("logs only safe validation details after a provider 200 response", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    try {
      await expect(executeAiJson({
        schema,
        messages: [{ role: "user", content: "test" }],
        temperature: 0,
        provider: providerFrom('{"slides":[{"index":2,"slide":{"type":"content","layout":"wrong"}}]}'),
        config: { ...config, maxRetries: 0, maxResponseBytes: 1_024 },
        aiStage: "composer",
        batchIndex: 2,
        expectedPlan: [{ index: 6, type: "content", layout: "text-image" }],
      })).rejects.toMatchObject({ code: "AI_RESPONSE_INVALID" })
      const events = warning.mock.calls
        .map(([line]) => typeof line === "string" ? JSON.parse(line) as Record<string, unknown> : null)
        .filter((event): event is Record<string, unknown> => event?.event === "response_invalid")
      expect(events[0]).toMatchObject({
        aiStage: "composer",
        batchIndex: 2,
        issueCount: expect.any(Number),
        firstIssuePath: expect.any(String),
        firstIssueCode: expect.any(String),
        expectedPlan: [{ index: 6, type: "content", layout: "text-image" }],
        receivedPlan: [{ index: 2, type: "content", layout: "wrong" }],
      })
      expect(JSON.stringify(events[0])).not.toContain("secret prompt")
    } finally {
      warning.mockRestore()
    }
  })

  it("rejects oversized responses before JSON parsing", () => {
    expect(() => parseAiResponse('{"value":"' + "x".repeat(100) + '"}', schema, 20))
      .toThrowError(expect.objectContaining({ code: "AI_OUTPUT_LIMIT_EXCEEDED" }))
  })

  it("times out a stalled provider", async () => {
    const provider: AiProvider = {
      complete: () => new Promise(() => undefined),
    }
    await expect(execute(provider, { maxRetries: 0 })).rejects.toMatchObject({ code: "AI_PROVIDER_TIMEOUT" })
  })

  it("classifies provider 5xx errors and retry exhaustion", async () => {
    const error = new AiError("AI_PROVIDER_UNAVAILABLE", { retryable: true })
    const provider = providerFrom(error, error)
    await expect(execute(provider)).rejects.toMatchObject({ code: "AI_PROVIDER_UNAVAILABLE" })
    expect(provider.complete).toHaveBeenCalledTimes(2)
  })

  it("honors bounded rate-limit retries", async () => {
    const rateLimit = new AiError("AI_PROVIDER_RATE_LIMITED", { retryable: true, retryAfterMs: 0 })
    const provider = providerFrom(rateLimit, '{"value":"ok"}')
    await expect(execute(provider)).resolves.toEqual({ value: "ok" })
    expect(provider.complete).toHaveBeenCalledTimes(2)
  })

  it("reads standard Retry-After when retry-after-ms is absent", () => {
    expect(classifyProviderError(apiError(429, "tokens", "rate_limit_exceeded")))
      .toMatchObject({ code: "AI_PROVIDER_RATE_LIMITED", retryAfterMs: 1_000 })
  })

  it("prefers millisecond Retry-After and never trusts an unbounded value", () => {
    const error = new OpenAI.APIError(
      429,
      { type: "tokens", code: "rate_limit_exceeded", message: "safe" },
      "safe",
      new Headers({ "retry-after-ms": "2500", "retry-after": "1" }),
    )
    expect(classifyProviderError(error)).toMatchObject({ retryAfterMs: 2_500 })

    const huge = new OpenAI.APIError(
      429,
      { type: "tokens", code: "rate_limit_exceeded", message: "safe" },
      "safe",
      new Headers({ "retry-after-ms": "999999999" }),
    )
    expect(classifyProviderError(huge)).toMatchObject({ retryAfterMs: 3_600_000 })
  })

  it("retries one HTTP 408 and uses the next successful response", async () => {
    const provider = providerFrom(
      apiError(408, "request_timeout", "request_timeout"),
      '{"value":"recovered"}'
    )
    await expect(execute(provider)).resolves.toEqual({ value: "recovered" })
    expect(provider.complete).toHaveBeenCalledTimes(2)
  })

  it("bounds repeated HTTP 408 retries and returns the timeout error", async () => {
    const provider = providerFrom(apiError(408, "request_timeout", "request_timeout"))
    await expect(execute(provider, { maxRetries: 2 })).rejects.toMatchObject({
      code: "AI_PROVIDER_TIMEOUT",
      retryable: true,
      upstreamStatus: 408,
    })
    expect(provider.complete).toHaveBeenCalledTimes(3)
  })

  it.each([400, 401, 403, 404])("does not retry HTTP %i", async (status) => {
    const provider = providerFrom(apiError(status, "request_error", "request_error"))
    await expect(execute(provider)).rejects.toBeInstanceOf(AiError)
    expect(provider.complete).toHaveBeenCalledTimes(1)
  })

  it("does not retry authentication or configuration errors", async () => {
    const provider = providerFrom(new AiError("AI_PROVIDER_CONFIGURATION_ERROR"))
    await expect(execute(provider)).rejects.toMatchObject({ code: "AI_PROVIDER_CONFIGURATION_ERROR" })
    expect(provider.complete).toHaveBeenCalledTimes(1)
  })

  it("succeeds after one bounded repair retry", async () => {
    const provider = providerFrom("invalid", '{"value":"repaired"}')
    await expect(execute(provider)).resolves.toEqual({ value: "repaired" })
    expect(provider.complete).toHaveBeenCalledTimes(2)
  })

  it("does not reach persistence after invalid output", async () => {
    const persist = vi.fn()
    await expect(execute(providerFrom("invalid"), { maxRetries: 0 }).then(persist))
      .rejects.toMatchObject({ code: "AI_RESPONSE_INVALID" })
    expect(persist).not.toHaveBeenCalled()
  })

  it.each([
    [400, "invalid_request_error", "json_validate_failed", "AI_RESPONSE_INVALID", true],
    [400, "invalid_request_error", "request_invalid", "AI_PROVIDER_REQUEST_INVALID", false],
    [408, "request_timeout", "request_timeout", "AI_PROVIDER_TIMEOUT", true],
    [404, "invalid_request_error", "model_not_found", "AI_PROVIDER_REQUEST_INVALID", false],
    [401, "authentication_error", "invalid_api_key", "AI_PROVIDER_CONFIGURATION_ERROR", false],
    [403, "permission_error", "permission_denied", "AI_PROVIDER_CONFIGURATION_ERROR", false],
    [429, "rate_limit_error", "rate_limit_exceeded", "AI_PROVIDER_RATE_LIMITED", true],
    [503, "server_error", "unavailable", "AI_PROVIDER_UNAVAILABLE", true],
  ])("maps upstream %i to %s", (status, type, providerCode, code, retryable) => {
    const error = apiError(status, type, providerCode)
    expect(classifyProviderError(error)).toMatchObject({
      code,
      retryable,
      upstreamStatus: status,
      providerCode,
      providerType: type,
      providerRequestId: "provider-request",
    })
  })
})
