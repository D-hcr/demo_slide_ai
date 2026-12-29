/** An uploaded picture, served only to the signed-in owner. There is no public address. */
import { ApiError, createRequestId } from "@/server/api/errors"
import { parseDocumentId } from "@/server/validation/request"
import { knowledgeError, requireUserId } from "@/server/knowledge/http"
import { findOwnedImage } from "@/server/knowledge/repository"
import { blobStore } from "@/server/knowledge/storage"

export async function GET(_request: Request, context: { params: Promise<{ assetId: string }> }) {
  const requestId = createRequestId()
  try {
    const userId = await requireUserId()
    const file = await findOwnedImage(userId, parseDocumentId((await context.params).assetId))
    const bytes = file ? await blobStore.get(file.storageKey) : null
    if (!file || !bytes) throw new ApiError("NOT_FOUND", 404, "Resource not found.")
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": file.mimeType,
        "content-disposition": "inline",
        "cache-control": "private, max-age=300",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cross-origin-resource-policy": "same-origin",
      },
    })
  } catch (error) {
    return knowledgeError(error, requestId)
  }
}
