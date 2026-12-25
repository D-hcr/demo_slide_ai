import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseJsonRequest } from "@/server/validation/request"
import { imageGenerationRequestSchema } from "@/server/validation/schemas"
import { ImageSecurityError } from "@/lib/export/imageData"
import { generateAndVerifyImage, withImageGenerationSlot } from "@/server/image/generation"
import { ZodError } from "zod"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const input = await parseJsonRequest(request, imageGenerationRequestSchema)
    const seed = typeof input.seed === "number"
      ? input.seed
      : typeof input.seed === "string"
        ? Number.parseInt(input.seed, 10)
        : crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000
    const { imageUrl, verified } = await withImageGenerationSlot(() =>
      generateAndVerifyImage({ prompt: input.prompt, seed, model: input.model })
    )
    return NextResponse.json({
      imageUrl,
      verified: true,
      mimeType: verified.mimeType,
      width: verified.width,
      height: verified.height,
      byteLength: verified.byteLength,
    }, { headers: { "x-request-id": requestId } })
  } catch (error) {
    if (error instanceof ZodError && process.env.NODE_ENV === "development") {
      console.warn(JSON.stringify({
        component: "image-generation", event: "validation_failed", requestId,
        issues: error.issues.map((issue) => ({ path: issue.path.join("."), code: issue.code })),
      }))
    }
    if (error instanceof ImageSecurityError) {
      console.warn(JSON.stringify({
        component: "image-generation", event: "verification_failed", requestId,
        code: error.code, upstreamStatus: error.upstreamStatus,
      }))
      if (error.code === "IMAGE_PROMPT_INVALID") {
        return apiErrorResponse("VALIDATION_ERROR", "Invalid request.", 422, requestId, {
          prompt: ["Image prompt is invalid."],
        })
      }
      return apiErrorResponse(
        "SERVICE_UNAVAILABLE",
        "The generated image could not be verified. Please retry.",
        error.code === "IMAGE_BUSY" ? 503 : error.code === "IMAGE_TIMEOUT" ? 504 : 502,
        requestId
      )
    }
    return handleApiError(error, requestId)
  }
}
