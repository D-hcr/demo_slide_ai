// /app/api/documents/latest/route.ts
import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { desc } from "drizzle-orm"
import { ownedPresentations } from "@/server/documents/list"
import { apiErrorResponse, createRequestId } from "@/server/api/errors"

export async function GET() {
  const requestId = createRequestId()
  const session = await auth()
  if (!session?.user?.id) {
    return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
  }

  const rows = await db
    .select()
    .from(schema.documents)
    .where(ownedPresentations(session.user.id))
    .orderBy(desc(schema.documents.updatedAt))
    .limit(1)

  return NextResponse.json(rows[0] ?? null)
}
