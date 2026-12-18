export async function readApiError(response: Response, fallback: string) {
  try {
    const payload = await response.json() as unknown
    if (typeof payload !== "object" || payload === null) return fallback
    const error = "error" in payload ? payload.error : undefined
    if (typeof error === "string" && error.trim()) return error
    if (typeof error === "object" && error !== null && "message" in error) {
      const message = error.message
      if (typeof message === "string" && message.trim()) return message
    }
  } catch {
    // Non-JSON responses use the safe caller-provided fallback.
  }
  return fallback
}
