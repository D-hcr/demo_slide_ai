/**
 * Structural check of an uploaded picture: the container is walked to its end
 * and its size read. Pixels are not decoded (no native decoder on Workers).
 */
import { KNOWLEDGE_LIMITS } from "./limits"

export type ImageInfo = { mimeType: "image/png" | "image/jpeg" | "image/webp"; width: number; height: number }

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let value = n
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (let index = 0; index < bytes.length; index += 1) crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function png(buffer: Buffer): ImageInfo | null {
  let offset = 8
  let width = 0
  let height = 0
  let hasData = false
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString("latin1", offset + 4, offset + 8)
    const end = offset + 12 + length
    if (end > buffer.length) return null
    if (crc32(buffer.subarray(offset + 4, end - 4)) !== buffer.readUInt32BE(end - 4)) return null
    if (type === "IHDR") {
      if (offset !== 8 || length !== 13) return null
      width = buffer.readUInt32BE(offset + 8)
      height = buffer.readUInt32BE(offset + 12)
    }
    if (type === "IDAT") hasData = true
    if (type === "IEND") return hasData ? { mimeType: "image/png", width, height } : null
    offset = end
  }
  return null
}

function jpeg(buffer: Buffer): ImageInfo | null {
  let offset = 2
  let size: { width: number; height: number } | null = null
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) return null
    const marker = buffer[offset + 1]
    if (marker === 0xff) { offset += 1; continue }
    const length = buffer.readUInt16BE(offset + 2)
    if (length < 2 || offset + 2 + length > buffer.length) return null
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      size = { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
    }
    // Compressed data follows; the file must still end with the end-of-image marker.
    if (marker === 0xda) {
      const end = buffer.lastIndexOf(Buffer.from([0xff, 0xd9]))
      return size && end > offset ? { mimeType: "image/jpeg", ...size } : null
    }
    offset += 2 + length
  }
  return null
}

function webp(buffer: Buffer): ImageInfo | null {
  if (buffer.length < 30 || buffer.readUInt32LE(4) + 8 > buffer.length) return null
  const chunk = buffer.toString("latin1", 12, 16)
  if (chunk === "VP8X") {
    return { mimeType: "image/webp", width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) }
  }
  if (chunk === "VP8 " && buffer[23] === 0x9d && buffer[24] === 0x01 && buffer[25] === 0x2a) {
    return { mimeType: "image/webp", width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff }
  }
  if (chunk === "VP8L" && buffer[20] === 0x2f) {
    const bits = buffer.readUInt32LE(21)
    return { mimeType: "image/webp", width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) }
  }
  return null
}

export function inspectImage(bytes: Uint8Array): ImageInfo | null {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const info = buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? png(buffer)
    : buffer[0] === 0xff && buffer[1] === 0xd8 ? jpeg(buffer)
      : buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP" ? webp(buffer)
        : null
  const limit = KNOWLEDGE_LIMITS.imagePixelsPerSide
  return info && info.width > 0 && info.height > 0 && info.width <= limit && info.height <= limit ? info : null
}
