import { describe, expect, it, vi } from "vitest"
import { apiErrorResponse, handleApiError } from "../../server/api/errors"
import {
  parseDocumentId,
  parseEmptyJsonRequest,
  parseJsonRequest,
  parseSlideId,
} from "../../server/validation/request"
import {
  documentUpdateRequestSchema,
  emptyRequestSchema,
  generatePresentationRequestSchema,
} from "../../server/validation/schemas"
import { readFile } from "node:fs/promises"
import { AiError } from "../../server/ai/errors"

function jsonRequest(body: string, contentType = "application/json") {
  return new Request("https://app.example/api", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  })
}

describe("API request validation", () => {
  it("accepts a valid bounded request", async () => {
    await expect(parseJsonRequest(
      jsonRequest(JSON.stringify({ topic: "Secure AI" })),
      generatePresentationRequestSchema
    )).resolves.toEqual({ topic: "Secure AI" })
  })

  it.each([
    ["invalid content type", jsonRequest("{}", "text/plain"), "UNSUPPORTED_MEDIA_TYPE"],
    ["invalid JSON", jsonRequest("{"), "INVALID_REQUEST"],
    ["missing required field", jsonRequest("{}"), "VALIDATION"],
  ])("rejects %s", async (_name, request, code) => {
    if (code === "VALIDATION") {
      await expect(parseJsonRequest(request, generatePresentationRequestSchema)).rejects.toHaveProperty("issues")
    } else {
      await expect(parseJsonRequest(request, generatePresentationRequestSchema)).rejects.toMatchObject({ code })
    }
  })

  it("enforces the actual streamed byte limit", async () => {
    const request = jsonRequest(JSON.stringify({ topic: "x".repeat(100) }))
    await expect(parseJsonRequest(request, generatePresentationRequestSchema, 20))
      .rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" })
  })

  it("rejects a declared body size before reading it", async () => {
    const request = new Request("https://app.example/api", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": "1000",
      },
      body: "{}",
    })
    await expect(parseJsonRequest(request, generatePresentationRequestSchema, 20))
      .rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" })
  })

  it("preserves the legacy empty create and duplicate request contract", async () => {
    const request = new Request("https://app.example/api", { method: "POST" })
    await expect(parseEmptyJsonRequest(request, emptyRequestSchema)).resolves.toEqual({})
  })

  it("rejects invalid document and slide IDs", () => {
    expect(() => parseDocumentId("../../etc/passwd")).toThrowError(expect.objectContaining({ code: "INVALID_REQUEST" }))
    expect(() => parseSlideId("bad id with spaces")).toThrowError(expect.objectContaining({ code: "INVALID_REQUEST" }))
  })

  it("rejects mass assignment fields", async () => {
    await expect(parseJsonRequest(jsonRequest(JSON.stringify({
      slides: [],
      userId: "attacker",
      version: 999,
    })), documentUpdateRequestSchema)).rejects.toHaveProperty("issues")
  })

  it("does not invoke downstream AI for an invalid request", async () => {
    const provider = vi.fn()
    await expect(
      parseJsonRequest(jsonRequest("{}"), generatePresentationRequestSchema).then(provider)
    ).rejects.toHaveProperty("issues")
    expect(provider).not.toHaveBeenCalled()
  })

  it("validates before AI execution and persistence in generation routes", async () => {
    const generateSource = await readFile("app/api/generate/route.ts", "utf8")
    expect(generateSource.indexOf("await parseJsonRequest")).toBeLessThan(generateSource.indexOf("await generateSlides"))
    expect(generateSource.indexOf("await generateSlides")).toBeLessThan(generateSource.indexOf("await db.insert"))

    const regenerateSource = await readFile("app/api/slides/regenerate/route.ts", "utf8")
    expect(regenerateSource.indexOf("await parseJsonRequest")).toBeLessThan(regenerateSource.indexOf("await regenerateSlideText"))
    expect(regenerateSource.indexOf("await regenerateSlideText")).toBeLessThan(regenerateSource.indexOf("await db.update"))
  })

  it("returns the consistent safe error envelope", async () => {
    const response = apiErrorResponse("VALIDATION_ERROR", "Invalid request.", 422, "request-123")
    await expect(response.json()).resolves.toEqual({
      error: { code: "VALIDATION_ERROR", message: "Invalid request.", requestId: "request-123" },
    })
    expect(response.status).toBe(422)
  })

  it("returns a safe Turkish rate-limit envelope and Retry-After header", async () => {
    const response = handleApiError(
      new AiError("AI_PROVIDER_RATE_LIMITED", { retryable: true, retryAfterMs: 2_100 }),
      "request-429",
    )
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "AI_PROVIDER_RATE_LIMITED",
        message: "AI servisi yoğun. Lütfen belirtilen süre sonra tekrar deneyin.",
        requestId: "request-429",
        retryAfterSeconds: 3,
      },
    })
    expect(response.headers.get("retry-after")).toBe("3")
  })
})
