import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { and, eq } from "drizzle-orm"
import { resolveDeckTheme } from "@/lib/theme/customTheme"
import { extractSlidesStateFromDoc } from "@/lib/artifacts/slidesArtifact"
import type { ExportSlide } from "@/lib/export/slidesExtract"
import { buildSlidesHtml } from "@/lib/export/pdfTemplate"
import { exportImageResolver } from "@/server/knowledge/assets"
import { PdfRenderError, renderPdfViaWorker } from "@/lib/export/pdfClient"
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

const START_WORKER_COMMAND = "npm --prefix workers/pdf-renderer run dev"

function logPdfFailure(requestId: string, code: string) {
  console.warn(JSON.stringify({ component: "pdf-export", requestId, code, startWorker: START_WORKER_COMMAND }))
}

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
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
      version: schema.documents.version,
      userId: schema.documents.userId,
    })
    .from(schema.documents)
    .where(and(eq(schema.documents.id, id), eq(schema.documents.userId, session.user.id)))
    .limit(1)

  const doc = rows[0]
  if (!doc) return apiErrorResponse("NOT_FOUND", "Resource not found.", 404, requestId)

  // The editor names the revision it has saved, so a stale deck is never exported.
  const requestedVersion = new URL(req.url).searchParams.get("version")
  if (requestedVersion !== null && Number(requestedVersion) !== doc.version) {
    return apiErrorResponse("CONFLICT", "Sunum başka bir yerde değişti. Sayfayı yenileyip tekrar dışa aktarın.", 409, requestId)
  }

  // Export the same canonical slides the editor renders. Reading never writes the document.
  const slides = extractSlidesStateFromDoc(doc).state.deck.slides as ExportSlide[]

  if (!slides.length) {
    return apiErrorResponse(
      "INVALID_REQUEST",
      "No slides to export.",
      400,
      requestId
    )
  }

  // images to data-uri (PDF dış istek azalır)
  const toDataUri = exportImageResolver(session.user.id)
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

  const theme = resolveDeckTheme(extractSlidesStateFromDoc(doc).state.deck)
  const html = buildSlidesHtml(slidesWithImages, theme)

  let pdfBuffer: Uint8Array
  try {
    const target = await resolvePdfRendererTarget()
    pdfBuffer = await renderPdfViaWorker({ target, html })
  } catch (error) {
    // A rejection from a running renderer is different from having no renderer at all.
    if (error instanceof PdfRenderError) {
      logPdfFailure(requestId, error.code)
      return apiErrorResponse(
        "PDF_RENDER_FAILED",
        `PDF oluşturulamadı (${error.code}). PPTX olarak indirebilir veya tekrar deneyebilirsiniz.`,
        error.status === 504 ? 504 : 502,
        requestId
      )
    }
    logPdfFailure(requestId, "PDF_WORKER_UNAVAILABLE")
    return apiErrorResponse(
      "PDF_WORKER_UNAVAILABLE",
      `PDF alınamadı: PDF oluşturma servisi (worker) çalışmıyor. Ayrı bir terminalde “${START_WORKER_COMMAND}” komutuyla başlatıp tekrar deneyin. PPTX indirme bundan etkilenmez.`,
      503,
      requestId
    )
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
