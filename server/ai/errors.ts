export type AiErrorCode =
  | "AI_PROVIDER_REQUEST_INVALID"
  | "AI_PROVIDER_CONFIGURATION_ERROR"
  | "AI_PROVIDER_RATE_LIMITED"
  | "AI_PROVIDER_TIMEOUT"
  | "AI_PROVIDER_UNAVAILABLE"
  | "AI_RESPONSE_INVALID"
  | "AI_OUTPUT_LIMIT_EXCEEDED"
  | "AI_INVALID_COMMAND"

export type AiValidationIssue = {
  path: string
  code: string
  message: string
}

export type AiPlanEntry = {
  index?: number
  type?: string
  layout?: string
}

const ERROR_STATUS: Record<AiErrorCode, number> = {
  AI_PROVIDER_REQUEST_INVALID: 502,
  AI_PROVIDER_CONFIGURATION_ERROR: 503,
  AI_PROVIDER_RATE_LIMITED: 429,
  AI_PROVIDER_TIMEOUT: 504,
  AI_PROVIDER_UNAVAILABLE: 503,
  AI_RESPONSE_INVALID: 502,
  AI_OUTPUT_LIMIT_EXCEEDED: 502,
  AI_INVALID_COMMAND: 422,
}

const SAFE_MESSAGE: Record<AiErrorCode, string> = {
  AI_PROVIDER_REQUEST_INVALID: "The AI provider rejected the configured model or request.",
  AI_PROVIDER_CONFIGURATION_ERROR: "The AI provider credentials or configuration are invalid.",
  AI_PROVIDER_RATE_LIMITED: "AI servisi yoğun. Lütfen belirtilen süre sonra tekrar deneyin.",
  AI_PROVIDER_TIMEOUT: "The AI provider timed out.",
  AI_PROVIDER_UNAVAILABLE: "The AI provider is temporarily unavailable.",
  AI_RESPONSE_INVALID: "AI response could not be validated. Please retry.",
  AI_OUTPUT_LIMIT_EXCEEDED: "The AI provider response exceeded the allowed size.",
  AI_INVALID_COMMAND: "The requested presentation edit could not be applied safely.",
}

export class AiError extends Error {
  readonly status: number
  readonly safeMessage: string

  constructor(
    public readonly code: AiErrorCode,
    options: {
      retryable?: boolean
      retryAfterMs?: number
      upstreamStatus?: number
      providerCode?: string
      providerType?: string
      providerRequestId?: string
      validationIssues?: AiValidationIssue[]
      receivedPlan?: AiPlanEntry[]
      cause?: unknown
    } = {}
  ) {
    super(code, { cause: options.cause })
    this.name = "AiError"
    this.status = ERROR_STATUS[code]
    this.safeMessage = SAFE_MESSAGE[code]
    this.retryable = options.retryable ?? false
    this.retryAfterMs = options.retryAfterMs
    this.upstreamStatus = options.upstreamStatus
    this.providerCode = options.providerCode
    this.providerType = options.providerType
    this.providerRequestId = options.providerRequestId
    this.validationIssues = options.validationIssues
    this.receivedPlan = options.receivedPlan
  }

  readonly retryable: boolean
  readonly retryAfterMs?: number
  readonly upstreamStatus?: number
  readonly providerCode?: string
  readonly providerType?: string
  readonly providerRequestId?: string
  readonly validationIssues?: AiValidationIssue[]
  readonly receivedPlan?: AiPlanEntry[]
}
