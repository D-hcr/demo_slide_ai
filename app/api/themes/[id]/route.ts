import { NextResponse } from "next/server"
import { z } from "zod"
import { auth } from "@/lib/auth"
import { ApiError, apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseJsonRequest } from "@/server/validation/request"
import { customThemeInputSchema, documentIdSchema } from "@/server/validation/schemas"
import { deleteTheme, updateTheme } from "@/server/theme/library"

const updateRequestSchema = z.object({ theme: customThemeInputSchema }).strict()

type Context = { params: Promise<{ id: string }> }

async function themeId(context: Context) {
  const parsed = documentIdSchema.safeParse((await context.params).id)
  if (!parsed.success) throw new ApiError("INVALID_REQUEST", 400, "Invalid theme ID.")
  return parsed.data
}

export async function PUT(request: Request, context: Context) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const id = await themeId(context)
    const input = await parseJsonRequest(request, updateRequestSchema)
    const result = await updateTheme(session.user.id, id, input.theme)
    return NextResponse.json(result, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}

export async function DELETE(_request: Request, context: Context) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const result = await deleteTheme(session.user.id, await themeId(context))
    return NextResponse.json(result, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
