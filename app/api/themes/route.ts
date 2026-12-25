import { NextResponse } from "next/server"
import { z } from "zod"
import { auth } from "@/lib/auth"
import { apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseJsonRequest } from "@/server/validation/request"
import { customThemeInputSchema } from "@/server/validation/schemas"
import { createTheme, loadThemeLibrary } from "@/server/theme/library"

const createRequestSchema = z.object({ theme: customThemeInputSchema }).strict()

export async function GET() {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const { themes } = await loadThemeLibrary(session.user.id)
    return NextResponse.json({ themes }, { headers: { "x-request-id": requestId, "Cache-Control": "no-store" } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}

export async function POST(request: Request) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const input = await parseJsonRequest(request, createRequestSchema)
    const result = await createTheme(session.user.id, input.theme)
    return NextResponse.json(result, { status: 201, headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
