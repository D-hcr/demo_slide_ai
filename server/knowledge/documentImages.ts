/**
 * The pictures embedded in a presentation's PDF and PPTX files, stored as its
 * image assets so slides and exports can use them like uploaded ones. A file
 * that gives up no picture is not an error: its slides stay text only.
 */
import { extractImages, getDocumentProxy } from "unpdf"
import { assetUrl, MAX_IMAGE_BYTES } from "@/lib/knowledge/shared"
import { normalizeFileName, sha256Hex } from "./files"
import { orderedSlides } from "./extract"
import { inspectImage } from "./image"
import { KNOWLEDGE_LIMITS } from "./limits"
import { logKnowledge } from "./log"
import * as repository from "./repository"
import { blobStore } from "./storage"
import { xmlTokens } from "./xml"
import { createZipByteReader, openZip } from "./zip"

export type DocumentImage = {
  url: string
  fileName: string
  /** The file it came from and where in it, to match the slides citing that place. */
  sourceDocumentId: string
  page?: number
  slide?: number
}

type Found = { bytes: Uint8Array; page?: number; slide?: number }

const MAXIMUM_PICTURES = 12
const SCANNED_PAGES = 100
/** Smaller pictures are icons, bullets and logos. */
const MINIMUM_WIDTH = 200
const MINIMUM_HEIGHT = 140

async function pdfPictures(bytes: Uint8Array): Promise<Found[]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), {
    verbosity: 0,
    // Pixels are needed, not browser bitmaps; a huge picture is skipped, not decoded.
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    maxImageSize: 16_000_000,
  })
  try {
    const found: Found[] = []
    for (let page = 1; page <= Math.min(pdf.numPages, SCANNED_PAGES) && found.length < MAXIMUM_PICTURES * 3; page += 1) {
      try {
        for (const image of await extractImages(pdf, page, { format: "png" })) {
          if (image.width >= MINIMUM_WIDTH && image.height >= MINIMUM_HEIGHT) found.push({ bytes: image.data, page })
        }
      } catch {
        // One unreadable page does not lose the pictures of the others.
      }
    }
    return found
  } finally {
    await pdf.loadingTask.destroy()
  }
}

async function pptxPictures(bytes: Uint8Array): Promise<Found[]> {
  const read = createZipByteReader(await openZip(bytes))
  const text = async (name: string) => {
    const part = await read(name)
    return part ? new TextDecoder().decode(part) : null
  }
  const found: Found[] = []
  for (const [index, name] of (await orderedSlides(text)).entries()) {
    const rels = await text(name.replace(/([^/]+)$/, "_rels/$1.rels"))
    for (const token of xmlTokens(rels ?? "")) {
      if (found.length >= MAXIMUM_PICTURES * 3) return found
      if (token.type !== "open" || token.name !== "Relationship" || !token.attributes.Type?.endsWith("/image")) continue
      if (token.attributes.TargetMode === "External") continue
      const target = (token.attributes.Target ?? "").replace(/^(?:\.\.\/|\/ppt\/)/, "ppt/")
      if (!/^ppt\/media\/[^/]+\.(?:png|jpe?g|webp)$/i.test(target)) continue
      const picture = await read(target)
      const size = picture ? inspectImage(picture) : null
      if (picture && size && size.width >= MINIMUM_WIDTH && size.height >= MINIMUM_HEIGHT) {
        found.push({ bytes: picture, slide: index + 1 })
      }
    }
  }
  return found
}

/** Stores one picture once per presentation and returns its asset ID. */
async function keep(scope: repository.Scope, fileName: string, bytes: Uint8Array, mimeType: string, room: () => boolean) {
  const sha256 = await sha256Hex(bytes)
  const existing = await repository.findBySha(scope, sha256)
  if (existing) return existing.kind === "image" ? existing : null
  if (!room()) return null
  const id = crypto.randomUUID()
  const storageKey = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "")
  const inserted = await repository.insertFile({
    id,
    userId: scope.userId,
    documentId: scope.documentId,
    kind: "image",
    fileName,
    mimeType,
    storageKey,
    fileSize: bytes.byteLength,
    sha256,
    status: "ready",
  })
  if (!inserted) return repository.findBySha(scope, sha256)
  try {
    await blobStore.put(storageKey, id, bytes)
  } catch (error) {
    await repository.deleteFile(scope, id)
    throw error
  }
  return inserted
}

export async function documentImages(scope: repository.Scope): Promise<DocumentImage[]> {
  const files = await repository.listFiles(scope)
  let slots = KNOWLEDGE_LIMITS.filesPerPresentation - files.length
  const images: DocumentImage[] = []
  const used = new Set<string>()
  // Oldest first, so the same files give the same order every time.
  for (const file of [...files].reverse()) {
    if (file.kind !== "document" || file.status !== "ready" || !/\.(?:pdf|pptx)$/i.test(file.fileName)) continue
    try {
      const bytes = await blobStore.get(file.storageKey)
      if (!bytes) continue
      const pdf = /\.pdf$/i.test(file.fileName)
      const found = await Promise.all((await (pdf ? pdfPictures(bytes) : pptxPictures(bytes)))
        .map(async (item) => ({ ...item, sha: await sha256Hex(item.bytes) })))
      const places = new Map<string, number>()
      for (const item of found) places.set(item.sha, (places.get(item.sha) ?? 0) + 1)
      for (const item of found) {
        if (images.length >= MAXIMUM_PICTURES) return images
        const size = inspectImage(item.bytes)
        // A picture repeated on three or more pages is a logo or a background.
        if (!size || item.bytes.byteLength > MAX_IMAGE_BYTES || (places.get(item.sha) ?? 0) >= 3 || used.has(item.sha)) continue
        used.add(item.sha)
        const extension = size.mimeType.split("/")[1].replace("jpeg", "jpg")
        const place = item.page ? `sayfa ${item.page}` : `slayt ${item.slide}`
        const stored = await keep(scope, normalizeFileName(`${file.fileName.replace(/\.\w+$/, "")} - ${place}.${extension}`), item.bytes, size.mimeType, () => slots-- > 0)
        if (!stored) continue
        images.push({
          url: assetUrl(stored.id),
          fileName: stored.fileName,
          sourceDocumentId: file.id,
          ...(item.page ? { page: item.page } : {}),
          ...(item.slide ? { slide: item.slide } : {}),
        })
      }
    } catch (error) {
      logKnowledge("image_extraction_failed", { fileId: file.id, reason: error instanceof Error ? error.name : "unknown" })
    }
  }
  return images
}
