import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { ZodError } from "zod"
import { ApiError, apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseJsonRequest } from "@/server/validation/request"
import { listPresentations } from "@/server/documents/list"
import { createDraft } from "@/server/documents/drafts"
import { createDocumentRequestSchema } from "@/server/validation/schemas"

async function parseCreateDocumentRequest(request: Request) {
  try {
    return await parseJsonRequest(request, createDocumentRequestSchema)
  } catch (error) {
    if (error instanceof ZodError) {
      throw new ApiError("VALIDATION_ERROR", 400, "Invalid request.")
    }
    throw error
  }
}

export async function GET() {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const documents = await listPresentations(session.user.id, 500)
    return NextResponse.json(documents, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}

/**
 * Starts a hidden draft for the files of a request the user just sent. There is
 * no way to create an empty, listed presentation.
 */
export async function POST(request: Request) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const input = await parseCreateDocumentRequest(request)
    const id = await createDraft(session.user.id, input.prompt)
    return NextResponse.json({ id }, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
