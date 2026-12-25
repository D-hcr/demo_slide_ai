import { NextResponse } from "next/server"
import { ZodError } from "zod"
import { AiError } from "@/server/ai/errors"

export type ApiErrorCode =
  | "INVALID_REQUEST"
  | "VALIDATION_ERROR"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "AUTHENTICATION_REQUIRED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "AI_JOB_IN_PROGRESS"
  | "SERVICE_UNAVAILABLE"
  | "PDF_WORKER_UNAVAILABLE"
  | "PDF_RENDER_FAILED"
  | "AI_PROVIDER_REQUEST_INVALID"
  | "AI_PROVIDER_CONFIGURATION_ERROR"
  | "AI_PROVIDER_RATE_LIMITED"
  | "AI_PROVIDER_TIMEOUT"
  | "AI_PROVIDER_UNAVAILABLE"
  | "AI_RESPONSE_INVALID"
  | "AI_OUTPUT_LIMIT_EXCEEDED"
  | "AI_INVALID_COMMAND"
  | "INTERNAL_ERROR"

export class ApiError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    public readonly status: number,
    message: string,
    public readonly details?: Record<string, string[]>
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export function createRequestId() {
  return crypto.randomUUID()
}

export function apiErrorResponse(
  code: ApiErrorCode,
  message: string,
  status: number,
  requestId = createRequestId(),
  details?: Record<string, string[]>,
  meta?: { retryAfterSeconds?: number }
) {
  const headers = new Headers({
    "cache-control": "no-store",
  })
  if (meta?.retryAfterSeconds !== undefined) {
    headers.set("retry-after", String(meta.retryAfterSeconds))
  }
  return NextResponse.json(
    {
      error: {
        code,
        message,
        requestId,
        ...(details ? { details } : {}),
        ...(meta?.retryAfterSeconds !== undefined ? { retryAfterSeconds: meta.retryAfterSeconds } : {}),
      },
    },
    { status, headers }
  )
}

function zodDetails(error: ZodError) {
  const details: Record<string, string[]> = {}
  for (const issue of error.issues) {
    const path = issue.path.length ? issue.path.join(".") : "request"
    details[path] = [...(details[path] ?? []), issue.message]
  }
  return details
}

export function handleApiError(error: unknown, requestId = createRequestId()) {
  if (error instanceof ApiError) {
    return apiErrorResponse(error.code, error.message, error.status, requestId, error.details)
  }
  if (error instanceof AiError) {
    if (error.code === "AI_PROVIDER_RATE_LIMITED") {
      const retryAfterSeconds = Math.max(1, Math.ceil((error.retryAfterMs ?? 1_000) / 1_000))
      return apiErrorResponse(
        error.code,
        "AI servisi yoğun. Lütfen belirtilen süre sonra tekrar deneyin.",
        error.status,
        requestId,
        undefined,
        { retryAfterSeconds }
      )
    }
    return apiErrorResponse(error.code, error.safeMessage, error.status, requestId)
  }
  if (error instanceof ZodError) {
    return apiErrorResponse("VALIDATION_ERROR", "Invalid request.", 422, requestId, zodDetails(error))
  }
  return apiErrorResponse("INTERNAL_ERROR", "An unexpected error occurred.", 500, requestId)
}
