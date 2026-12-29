import JSZip from "jszip"
import { KNOWLEDGE_LIMITS } from "./limits"
import { IngestError } from "./errors"

export async function openZip(bytes: Uint8Array) {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new IngestError("Dosya açılamadı; bozuk veya şifreli olabilir.")
  }
  if (Object.keys(zip.files).length > KNOWLEDGE_LIMITS.zipEntries) throw new IngestError("Dosya çok fazla parça içeriyor.")
  return zip
}

/**
 * Reads parts while counting what really comes out, so a small archive that
 * expands to gigabytes is stopped instead of trusted by its header.
 */
export function createZipByteReader(zip: JSZip, budget: number = KNOWLEDGE_LIMITS.unzippedBytes) {
  let used = 0
  return async (name: string): Promise<Uint8Array | null> => {
    const file = zip.file(name)
    if (!file) return null
    const chunks: Uint8Array[] = []
    await new Promise<void>((resolve, reject) => {
      // JSZip's streaming API is public but missing from its type definitions.
      const stream = (file as unknown as {
        internalStream: (type: "uint8array") => {
          on: (event: string, handler: (value: never) => void) => unknown
          pause: () => void
          resume: () => void
        }
      }).internalStream("uint8array")
      stream.on("data", ((chunk: Uint8Array) => {
        used += chunk.byteLength
        if (used > budget) {
          stream.pause()
          reject(new IngestError("Dosyanın açılmış hali çok büyük."))
          return
        }
        chunks.push(chunk)
      }) as (value: never) => void)
      stream.on("error", (() => reject(new IngestError("Dosya açılamadı; bozuk olabilir."))) as (value: never) => void)
      stream.on("end", (() => resolve()) as (value: never) => void)
      stream.resume()
    })
    return Buffer.concat(chunks)
  }
}

/** XML parts as text, under the same size limit. */
export function createZipReader(zip: JSZip, budget?: number) {
  const read = createZipByteReader(zip, budget)
  return async (name: string): Promise<string | null> => {
    const bytes = await read(name)
    return bytes ? new TextDecoder().decode(bytes) : null
  }
}
