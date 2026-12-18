import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { and, eq } from "drizzle-orm"
import { getThemeByName } from "@/lib/slideThemes"
import { extractSlidesFromContent } from "@/lib/export/slidesExtract"
import { buildSlidesHtml } from "@/lib/export/pdfTemplate"
import { toDataUri } from "@/lib/export/imageData"
import { renderPdfViaWorker } from "@/lib/export/pdfClient"
import { resolvePdfRendererTarget } from "@/lib/export/pdfRuntime"
import { apiErrorResponse, createRequestId } from "@/server/api/errors"
import { documentIdSchema } from "@/server/validation/schemas"

export const maxDuration = 120
export const dynamic = "force-dynamic"
export const runtime = "nodejs"

function safeFilename(name: string) {
  const base = (name || "sunum").trim()
  const cleaned = base.replace(/[\/\\:*?"<>|]+/g, "-")
  return cleaned.slice(0, 120) || "sunum"
}

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as JsonRecord
    : null
}

function safeJson(raw: unknown): JsonRecord | null {
  if (!raw) return null
  if (typeof raw === "string") {
    try {
      return asRecord(JSON.parse(raw))
    } catch {
      return null
    }
  }
  return asRecord(raw)
}

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = createRequestId()
  const session = await auth()
  if (!session?.user?.id) {
    return apiErrorResponse("AUTHENTICATION_REQUIRED", "Authentication required.", 401, requestId)
  }

  const parsedId = documentIdSchema.safeParse((await context.params).id)
  if (!parsedId.success) return apiErrorResponse("INVALID_REQUEST", "Invalid document ID.", 400, requestId)
  const id = parsedId.data

  const rows = await db
    .select({
      id: schema.documents.id,
      title: schema.documents.title,
      themeName: schema.documents.themeName,
      content: schema.documents.content,
      userId: schema.documents.userId,
    })
    .from(schema.documents)
    .where(and(eq(schema.documents.id, id), eq(schema.documents.userId, session.user.id)))
    .limit(1)

  const doc = rows[0]
  if (!doc) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)

  const rawContent = doc.content
  const slides = extractSlidesFromContent(rawContent)

  if (!slides.length) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      "No slides to export.",
      400,
      requestId
    )
  }

  // meta update (scoped)
  const rawObj = safeJson(rawContent)
  if (rawObj) {
    const artifact = asRecord(rawObj.artifact) ?? {}
    const meta = asRecord(artifact.meta) ?? {}
    await db
      .update(schema.documents)
      .set({
        content: {
          ...rawObj,
          artifact: {
            ...artifact,
            meta: {
              ...meta,
              lastAction: "export",
              lastExport: "pdf",
            },
          },
        },
        updatedAt: new Date(),
      })
      .where(and(eq(schema.documents.id, doc.id), eq(schema.documents.userId, session.user.id)))
  }

  // images to data-uri (PDF dış istek azalır)
  const slidesWithImages = await Promise.all(
    slides.map(async (s) => {
      const url = typeof s.imageUrl === "string" ? s.imageUrl : ""
      const data = url ? await toDataUri(url, { timeoutMs: 25_000 }) : ""
      const elements = await Promise.all((s.elements ?? []).map(async (element) => ({
        ...element,
        ...(element.type === "image" && element.imageUrl
          ? { imageUrl: await toDataUri(element.imageUrl, { timeoutMs: 25_000 }) }
          : {}),
      })))
      return { ...s, ...(data ? { imageUrl: data } : {}), elements }
    })
  )

  const theme = getThemeByName(doc.themeName ?? "Default")
  const html = buildSlidesHtml(slidesWithImages, theme)

  let pdfBuffer: Uint8Array
  try {
    const target = await resolvePdfRendererTarget()
    pdfBuffer = await renderPdfViaWorker({ target, html })
  } catch {
    return apiErrorResponse("SERVICE_UNAVAILABLE", "PDF export is temporarily unavailable.", 503, requestId)
  }

  const filename = encodeURIComponent(safeFilename(doc.title) + ".pdf")

  const pdfBody = new Uint8Array(pdfBuffer).buffer
  return new NextResponse(pdfBody, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename*=UTF-8''${filename}`,
      "Cache-Control": "no-store",
    },
  })
}
