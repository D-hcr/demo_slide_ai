export type AiLogEvent = {
  level: "info" | "warn" | "error"
  event: "provider_success" | "provider_failure" | "response_invalid" | "retry_scheduled" | "quality_check"
  stage: "request" | "timeout" | "response_validation"
  aiStage?: "planner" | "composer" | "repair" | "quality-check"
  schemaVersion?: string
  model: string
  appRequestId?: string
  providerRequestId?: string
  upstreamStatus?: number
  providerCode?: string
  providerType?: string
  errorCode?: string
  attempt?: number
  elapsedMs?: number
  retryable?: boolean
  retryAfterMs?: number
  finishReason?: string
  outputTokens?: number
}

export function logAiEvent(event: AiLogEvent) {
  const payload = JSON.stringify({ component: "ai-runtime", ...event })
  if (event.level === "error") console.error(payload)
  else if (event.level === "warn") console.warn(payload)
  else console.info(payload)
}
