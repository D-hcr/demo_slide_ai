import { and, eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { db, schema } from "@/db"
import { extractSlidesStateFromDoc } from "@/lib/artifacts/slidesArtifact"
import { ApiError, createRequestId } from "@/server/api/errors"
import { parseDocumentId } from "@/server/validation/request"
import { usedAssetIds } from "@/server/knowledge/assets"
import { knowledgeError, requireScope, requireUserId } from "@/server/knowledge/http"
import { logKnowledge } from "@/server/knowledge/log"
import { deleteFile, findFile } from "@/server/knowledge/repository"

export async function DELETE(_request: Request, context: { params: Promise<{ id: string; knowledgeId: string }> }) {
  const requestId = createRequestId()
  try {
    const userId = await requireUserId()
    const params = await context.params
    const scope = await requireScope(userId, parseDocumentId(params.id))
    const fileId = parseDocumentId(params.knowledgeId)
    const file = await findFile(scope, fileId)
    if (!file) throw new ApiError("NOT_FOUND", 404, "Resource not found.")
    if (file.kind === "image") {
      const [document] = await db
        .select({ id: schema.documents.id, title: schema.documents.title, content: schema.documents.content, themeName: schema.documents.themeName })
        .from(schema.documents)
        .where(and(eq(schema.documents.id, scope.documentId), eq(schema.documents.userId, userId)))
        .limit(1)
      if (document && usedAssetIds(extractSlidesStateFromDoc(document).state.deck).has(fileId)) {
        throw new ApiError("CONFLICT", 409, "Bu görsel bir slaytta kullanılıyor. Önce slayttan kaldırın.")
      }
    }
    if (!await deleteFile(scope, fileId)) throw new ApiError("NOT_FOUND", 404, "Resource not found.")
    logKnowledge("deleted", { requestId, fileId })
    return NextResponse.json({ deleted: true }, { headers: { "x-request-id": requestId } })
  } catch (error) {
    return knowledgeError(error, requestId)
  }
}
