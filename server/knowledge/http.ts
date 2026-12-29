/** Shared checks of the knowledge routes: signed in, then owner, then schema. */
import { auth } from "@/lib/auth"
import { ApiError, apiErrorResponse, handleApiError } from "@/server/api/errors"
import * as repository from "./repository"

export const MISSING_TABLES_MESSAGE = "Doküman özellikleri henüz etkin değil: veritabanı migration'ı uygulanmamış."

export async function requireUserId() {
  const session = await auth()
  if (!session?.user?.id) {
    throw new ApiError("AUTHENTICATION_REQUIRED", 401, "Authentication required.")
  }
  return session.user.id
}

export async function requireScope(userId: string, documentId: string): Promise<repository.Scope> {
  const scope = { userId, documentId }
  if (!await repository.ownsPresentation(scope)) throw new ApiError("NOT_FOUND", 404, "Resource not found.")
  return scope
}

export function knowledgeError(error: unknown, requestId: string) {
  if (repository.isMissingTable(error)) {
    return apiErrorResponse("SERVICE_UNAVAILABLE", MISSING_TABLES_MESSAGE, 503, requestId)
  }
  return handleApiError(error, requestId)
}
