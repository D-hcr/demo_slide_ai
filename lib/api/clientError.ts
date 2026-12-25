export type ApiErrorInfo = {
  code?: string
  message: string
  retryAfterSeconds?: number
  requestId?: string
}

export async function readApiErrorInfo(response: Response, fallback: string): Promise<ApiErrorInfo> {
  try {
    const payload = await response.json() as unknown
    if (typeof payload !== "object" || payload === null) return { message: fallback }
    const error = "error" in payload ? payload.error : undefined
    if (typeof error === "string" && error.trim()) return { message: error }
    if (typeof error === "object" && error !== null && "message" in error) {
      const message = error.message
      if (typeof message === "string" && message.trim()) {
        return {
          message,
          code: "code" in error && typeof error.code === "string" ? error.code : undefined,
          requestId: "requestId" in error && typeof error.requestId === "string" ? error.requestId : undefined,
          retryAfterSeconds: "retryAfterSeconds" in error && typeof error.retryAfterSeconds === "number"
            ? Math.max(0, Math.ceil(error.retryAfterSeconds))
            : undefined,
        }
      }
    }
  } catch {
    // Non-JSON responses use the safe caller-provided fallback.
  }
  return { message: fallback }
}

export async function readApiError(response: Response, fallback: string) {
  return (await readApiErrorInfo(response, fallback)).message
}
