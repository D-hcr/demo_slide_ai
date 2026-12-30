import { after, NextResponse } from "next/server"
import { PICTURE_NEEDS_PRESENTATION, uploadKind } from "@/lib/knowledge/shared"
import { ApiError, createRequestId } from "@/server/api/errors"
import { parseDocumentId } from "@/server/validation/request"
import { maximumBytes } from "@/server/knowledge/files"
import { knowledgeError, requireScope, requireUserId } from "@/server/knowledge/http"
import { ingestFile } from "@/server/knowledge/ingest"
import { hasSlides, isMissingTable, listFiles, toKnowledgeFile } from "@/server/knowledge/repository"
import { searchMethod } from "@/server/knowledge/chat"
import { acceptUpload } from "@/server/knowledge/upload"

type Context = { params: Promise<{ id: string }> }

async function readUpload(request: Request, maxBytes: number) {
  const tooLarge = () => new ApiError("PAYLOAD_TOO_LARGE", 413, `Dosya en fazla ${Math.round(maxBytes / 1024 / 1024)} MB olabilir.`)
  if (Number(request.headers.get("content-length") ?? "0") > maxBytes) throw tooLarge()
  if (!request.body) throw new ApiError("INVALID_REQUEST", 400, "Dosya boş.")
  const reader = request.body.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel("request-size-limit")
      throw tooLarge()
    }
    parts.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  return bytes
}

export async function GET(_request: Request, context: Context) {
  const requestId = createRequestId()
  try {
    const userId = await requireUserId()
    const scope = await requireScope(userId, parseDocumentId((await context.params).id))
    let files
    try {
      files = (await listFiles(scope)).map((file) => toKnowledgeFile(file))
    } catch (error) {
      if (!isMissingTable(error)) throw error
      return NextResponse.json({ available: false, files: [] }, { headers: { "cache-control": "no-store" } })
    }
    return NextResponse.json(
      { available: true, files, search: searchMethod() },
      { headers: { "cache-control": "no-store", "x-request-id": requestId } },
    )
  } catch (error) {
    return knowledgeError(error, requestId)
  }
}

/** The body is the file itself; its name travels URI-encoded in `x-file-name`. */
export async function POST(request: Request, context: Context) {
  const requestId = createRequestId()
  try {
    const userId = await requireUserId()
    const scope = await requireScope(userId, parseDocumentId((await context.params).id))
    let fileName = ""
    try {
      fileName = decodeURIComponent(request.headers.get("x-file-name") ?? "")
    } catch {
      // Rejected below together with a missing name.
    }
    if (!fileName || fileName.length > 1_000) throw new ApiError("INVALID_REQUEST", 400, "Dosya adı eksik veya geçersiz.")
    // A draft only holds the documents a deck will be written from.
    if (uploadKind(fileName) === "image" && !await hasSlides(scope)) {
      throw new ApiError("CONFLICT", 409, PICTURE_NEEDS_PRESENTATION)
    }
    const bytes = await readUpload(request, maximumBytes(uploadKind(fileName) ?? "document"))
    const { record, duplicate, needsIngest } = await acceptUpload(scope, {
      fileName,
      declaredMime: request.headers.get("content-type") ?? "",
      bytes,
    })
    // The response does not wait for extraction; the client polls the status.
    if (needsIngest) after(() => ingestFile(scope, record.id))
    return NextResponse.json(
      { file: toKnowledgeFile(record), duplicate },
      { status: duplicate ? 200 : 201, headers: { "cache-control": "no-store", "x-request-id": requestId } },
    )
  } catch (error) {
    return knowledgeError(error, requestId)
  }
}
