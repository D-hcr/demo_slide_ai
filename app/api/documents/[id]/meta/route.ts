import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { and, eq } from "drizzle-orm"
import { apiErrorResponse, createRequestId, handleApiError } from "@/server/api/errors"
import { parseDocumentId, parseJsonRequest } from "@/server/validation/request"
import { documentMetadataRequestSchema } from "@/server/validation/schemas"

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = createRequestId()
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
    }
    const documentId = parseDocumentId((await context.params).id)
    const input = await parseJsonRequest(request, documentMetadataRequestSchema)
    const now = new Date()
    await db.update(schema.documents).set({
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.themeName !== undefined ? { themeName: input.themeName } : {}),
      updatedAt: now,
    }).where(and(eq(schema.documents.id, documentId), eq(schema.documents.userId, session.user.id)))

    const updatedRows = await db
      .select({
        id: schema.documents.id,
        title: schema.documents.title,
        themeName: schema.documents.themeName,
        updatedAt: schema.documents.updatedAt,
      })
      .from(schema.documents)
      .where(and(eq(schema.documents.id, documentId), eq(schema.documents.userId, session.user.id)))
      .limit(1)
    if (!updatedRows[0]) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)
    return NextResponse.json(updatedRows[0], { headers: { "x-request-id": requestId } })
  } catch (error) {
    return handleApiError(error, requestId)
  }
}
