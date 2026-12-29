/** Uploaded pictures used by slides: embedding them in exports and copying them. */
import { toDataUri } from "@/lib/export/imageData"
import { assetIdFrom, assetUrl } from "@/lib/knowledge/shared"
import type { SlideDeck } from "@/server/validation/schemas"
import * as repository from "./repository"
import { blobStore } from "./storage"

async function ownedImage(userId: string, id: string) {
  const file = await repository.findOwnedImage(userId, id)
  const bytes = file ? await blobStore.get(file.storageKey) : null
  return file && bytes ? { file, bytes } : null
}

/**
 * Like toDataUri, and also reads the exporting user's own uploaded pictures from
 * storage. Anything that cannot be read becomes "" so the export still works.
 */
export function exportImageResolver(userId: string) {
  return async (url: string, options?: Parameters<typeof toDataUri>[1]) => {
    const assetId = assetIdFrom(url)
    if (!assetId) return toDataUri(url, options)
    try {
      const image = await ownedImage(userId, assetId)
      return image ? `data:${image.file.mimeType};base64,${Buffer.from(image.bytes).toString("base64")}` : ""
    } catch {
      return ""
    }
  }
}

/**
 * Gives a duplicated presentation its own copies of the uploaded pictures, so
 * deleting the original does not empty the copy. Returns the deck with the new
 * addresses and a step to run once the new presentation row exists.
 */
export function planImageCopies(userId: string, deck: SlideDeck, documentId: string) {
  const ids = new Map<string, string>()
  const move = <T extends string | undefined>(url: T) => {
    const source = assetIdFrom(url)
    if (!source) return url
    if (!ids.has(source)) ids.set(source, crypto.randomUUID())
    return assetUrl(ids.get(source)!) as T
  }
  const slides = deck.slides.map((slide) => ({
    ...slide,
    ...(slide.imageUrl ? { imageUrl: move(slide.imageUrl) } : {}),
    ...(slide.background?.imageUrl ? { background: { ...slide.background, imageUrl: move(slide.background.imageUrl) } } : {}),
    ...(slide.elements ? {
      elements: slide.elements.map((element) => element.imageUrl ? { ...element, imageUrl: move(element.imageUrl) } : element),
    } : {}),
  }))
  return {
    deck: { ...deck, slides },
    async copy() {
      for (const [sourceId, id] of ids) {
        const image = await ownedImage(userId, sourceId)
        if (!image) continue
        const storageKey = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "")
        const inserted = await repository.insertFile({
          id,
          userId,
          documentId,
          kind: "image",
          fileName: image.file.fileName,
          mimeType: image.file.mimeType,
          storageKey,
          fileSize: image.file.fileSize,
          sha256: image.file.sha256,
          status: "ready",
        })
        if (inserted) await blobStore.put(storageKey, id, image.bytes)
      }
    },
  }
}

/** Every uploaded picture a deck shows. */
export function usedAssetIds(deck: SlideDeck) {
  return new Set(deck.slides.flatMap((slide) => [
    slide.imageUrl,
    slide.background?.imageUrl,
    ...(slide.elements ?? []).map((element) => element.imageUrl),
  ].flatMap((url) => assetIdFrom(url) ?? [])))
}
