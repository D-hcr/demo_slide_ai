import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseJsonRequest } from "@/server/validation/request"
import { imageGenerationRequestSchema } from "@/server/validation/schemas"
import { fetchVerifiedImage, ImageSecurityError } from "@/lib/export/imageData"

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
    const model = input.model ? `&model=${encodeURIComponent(input.model)}` : ""
    const imageUrl = [
      `https://image.pollinations.ai/prompt/${encodeURIComponent(input.prompt)}`,
      `?width=1280&height=720&seed=${seed}&v=${Date.now()}${model}`,
    ].join("")
    const verified = await fetchVerifiedImage(imageUrl, { timeoutMs: 25_000 })
    return NextResponse.json({
      imageUrl,
      verified: true,
      mimeType: verified.mimeType,
      width: verified.width,
      height: verified.height,
      byteLength: verified.byteLength,
    }, { headers: { "x-request-id": requestId } })
  } catch (error) {
    if (error instanceof ImageSecurityError) {
      return apiErrorResponse(
        "SERVICE_UNAVAILABLE",
        "The generated image could not be verified. Please retry.",
        error.code === "IMAGE_TIMEOUT" ? 504 : 502,
        requestId
      )
    }
    return handleApiError(error, requestId)
  }
}
