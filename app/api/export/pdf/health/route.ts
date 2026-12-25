import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { checkPdfRenderer } from "@/lib/export/pdfClient"
import { resolvePdfRendererTarget } from "@/lib/export/pdfRuntime"
import { apiErrorResponse, createRequestId } from "@/server/api/errors"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET() {
  const requestId = createRequestId()
  const session = await auth()
  if (!session?.user?.id) {
    return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
  }

  let ready = false
  try {
    ready = await checkPdfRenderer(await resolvePdfRendererTarget())
  } catch {
    // Missing configuration is the same answer for the editor: PDF is not available.
  }
  return NextResponse.json(
    { status: ready ? "ready" : "unavailable" },
    { headers: { "Cache-Control": "no-store", "x-request-id": requestId } }
  )
}
