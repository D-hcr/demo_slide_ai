export type AiLogEvent = {
  level: "info" | "warn" | "error"
  event: "provider_success" | "provider_failure" | "response_invalid" | "retry_scheduled" | "quality_check" | "fallback_used"
  stage: "request" | "timeout" | "response_validation"
  aiStage?: "planner" | "composer" | "repair" | "quality-check"
  schemaVersion?: string
  model: string
  appRequestId?: string
  /** What the call was for, e.g. "deck_plan" or "grounded_answer". */
  promptType?: string
  retrievedChunkCount?: number
  sourceCount?: number
  validationResult?: "valid" | "invalid" | "issues"
  providerRequestId?: string
  upstreamStatus?: number
  providerCode?: string
  providerType?: string
  errorCode?: string
  attempt?: number
  batchIndex?: number
  elapsedMs?: number
  retryable?: boolean
  retryAfterMs?: number
  finishReason?: string
  outputTokens?: number
  issueCount?: number
  firstIssuePath?: string
  firstIssueCode?: string
  firstIssueMessage?: string
  expectedPlan?: Array<{ index?: number; type?: string; layout?: string }>
  receivedPlan?: Array<{ index?: number; type?: string; layout?: string }>
  fallbackSlideIndex?: number
}

export function logAiEvent(event: AiLogEvent) {
  const payload = JSON.stringify({ component: "ai-runtime", ...event })
  if (event.level === "error") console.error(payload)
  else if (event.level === "warn") console.warn(payload)
  else console.info(payload)
}
