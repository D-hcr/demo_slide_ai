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
  | "SERVICE_UNAVAILABLE"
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
  details?: Record<string, string[]>
) {
  return NextResponse.json(
    { error: { code, message, requestId, ...(details ? { details } : {}) } },
    { status, headers: { "cache-control": "no-store" } }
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
    return apiErrorResponse(error.code, error.safeMessage, error.status, requestId)
  }
  if (error instanceof ZodError) {
    return apiErrorResponse("VALIDATION_ERROR", "Invalid request.", 422, requestId, zodDetails(error))
  }
  return apiErrorResponse("INTERNAL_ERROR", "An unexpected error occurred.", 500, requestId)
}
