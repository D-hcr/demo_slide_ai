// /app/api/documents/[id]/export/pptx/route.ts
import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { db, schema } from "@/db"
import { and, eq } from "drizzle-orm"
import { resolveDeckTheme } from "@/lib/theme/customTheme"
import { extractSlidesStateFromDoc } from "@/lib/artifacts/slidesArtifact"
import type { ExportSlide } from "@/lib/export/slidesExtract"
import { buildPptxBuffer } from "@/lib/export/pptxTemplate"
import { exportImageResolver } from "@/server/knowledge/assets"
import { apiErrorResponse, createRequestId } from "@/server/api/errors"
import { documentIdSchema } from "@/server/validation/schemas"

export const dynamic = "force-dynamic"

function safeFilename(name: string) {
  const base = (name || "sunum").trim()
  const cleaned = base.replace(/[\/\\:*?"<>|]+/g, "-")
  return cleaned.slice(0, 120) || "sunum"
}

function normalizeLayoutForExport(s: ExportSlide) {
  const layout = (s?.layout as string) || "text-left"
  const hasImage = !!(s?.imageUrl || s?.imageData || (typeof s?.imagePrompt === "string" && s.imagePrompt.trim()))
  if (layout === "full-image" && !hasImage) return "text-left"
  if (layout === "image-left" || layout === "text-left" || layout === "full-image") return layout
  return "text-left"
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

  // imageData embed
  const toDataUri = exportImageResolver(session.user.id)
  const prepared = await Promise.all(
    slides.map(async (s) => {
      const imageUrl = typeof s.imageUrl === "string" ? s.imageUrl : ""
      const alreadyData = imageUrl.startsWith("data:") ? imageUrl : ""
      const imageData = alreadyData || (imageUrl ? await toDataUri(imageUrl) : "")
      const elements = await Promise.all((s.elements ?? []).map(async (element) => ({
        ...element,
        ...(element.type === "image" && element.imageUrl
          ? { imageUrl: await toDataUri(element.imageUrl) }
          : {}),
      })))
      return { ...s, layout: normalizeLayoutForExport(s), imageData: imageData || "", elements }
    })
  )

  const theme = resolveDeckTheme(extractSlidesStateFromDoc(doc).state.deck)
  const buffer = await buildPptxBuffer({
    slides: prepared,
    theme,
    deckTitle: doc.title ?? "Sunum",
  })

  const filename = encodeURIComponent(safeFilename(doc.title) + ".pptx")

  const pptxBody = new Uint8Array(buffer).buffer
  return new NextResponse(pptxBody, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "Content-Disposition": `attachment; filename*=UTF-8''${filename}`,
      "Cache-Control": "no-store",
    },
  })
}
