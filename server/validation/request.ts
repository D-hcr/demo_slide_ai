import type { z } from "zod"
import { ApiError } from "@/server/api/errors"
import { LIMITS } from "@/server/validation/limits"
import { documentIdSchema, slideIdSchema } from "@/server/validation/schemas"

async function readLimitedBody(request: Request, maxBytes: number) {
  const declaredLength = Number(request.headers.get("content-length") ?? "0")
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new ApiError("PAYLOAD_TOO_LARGE", 413, "Request payload is too large.")
  }
  if (!request.body) throw new ApiError("INVALID_REQUEST", 400, "Request body is required.")

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel("request-size-limit")
        throw new ApiError("PAYLOAD_TOO_LARGE", 413, "Request payload is too large.")
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    throw new ApiError("INVALID_REQUEST", 400, "Request body must be valid UTF-8.")
  }
}

export async function parseJsonRequest<Schema extends z.ZodType>(
  request: Request,
  schema: Schema,
  maxBytes = LIMITS.requestBodyBytes
): Promise<z.infer<Schema>> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase()
  if (contentType !== "application/json") {
    throw new ApiError("UNSUPPORTED_MEDIA_TYPE", 415, "Content-Type must be application/json.")
  }

  const raw = await readLimitedBody(request, maxBytes)
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new ApiError("INVALID_REQUEST", 400, "Request body contains invalid JSON.")
  }

  const parsed = schema.safeParse(value)
  if (!parsed.success) throw parsed.error
  return parsed.data
}

export async function parseEmptyJsonRequest<Schema extends z.ZodType>(
  request: Request,
  schema: Schema
): Promise<z.infer<Schema>> {
  if (!request.body && !request.headers.has("content-type")) {
    const parsed = schema.safeParse({})
    if (!parsed.success) throw parsed.error
    return parsed.data
  }
  return parseJsonRequest(request, schema)
}

export function parseDocumentId(value: string) {
  const parsed = documentIdSchema.safeParse(value)
  if (!parsed.success) throw new ApiError("INVALID_REQUEST", 400, "Invalid document ID.")
  return parsed.data
}

export function parseSlideId(value: string) {
  const parsed = slideIdSchema.safeParse(value)
  if (!parsed.success) throw new ApiError("INVALID_REQUEST", 400, "Invalid slide ID.")
  return parsed.data
}
