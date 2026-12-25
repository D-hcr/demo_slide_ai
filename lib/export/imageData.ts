const DEFAULT_MAX_IMAGE_BYTES = 8 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MIN_IMAGE_BYTES = 1_024
const DEFAULT_MIN_IMAGE_WIDTH = 320
const DEFAULT_MIN_IMAGE_HEIGHT = 180
const DEFAULT_ALLOWED_HOSTS = ["image.pollinations.ai"]

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
])

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export type ImageFetchEnvironment = {
  NODE_ENV?: string
  IMAGE_FETCH_ALLOWED_HOSTS?: string
  APP_ORIGIN?: string
}

export type SecureImageFetchOptions = {
  env?: ImageFetchEnvironment
  fetchImpl?: FetchLike
  maxBytes?: number
  timeoutMs?: number
}

export class ImageSecurityError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly upstreamStatus?: number,
  ) {
    super(message)
    this.name = "ImageSecurityError"
  }
}

function normalizeHostname(hostname: string) {
  return hostname.replace(/^\[/, "").replace(/\]$/, "").replace(/\.$/, "").toLowerCase()
}

function parseAllowedHosts(env: ImageFetchEnvironment) {
  const configured = (env.IMAGE_FETCH_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((host) => normalizeHostname(host.trim()))
    .filter(Boolean)

  return new Set(configured.length ? configured : DEFAULT_ALLOWED_HOSTS)
}

function parseIpv4(hostname: string) {
  const parts = hostname.split(".")
  if (parts.length !== 4) return null
  const octets = parts.map((part) => Number(part))
  if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null
  return octets
}

function parseIpv6(hostname: string): number[] | null {
  if (!hostname.includes(":")) return null
  const sides = hostname.split("::")
  if (sides.length > 2) return null
  const left = sides[0] ? sides[0].split(":") : []
  const right = sides[1] ? sides[1].split(":") : []
  const missing = 8 - left.length - right.length
  if (missing < 0 || (sides.length === 1 && missing !== 0)) return null
  const parts = [...left, ...Array(missing).fill("0"), ...right]
  const words = parts.map((part) => Number.parseInt(part || "0", 16))
  if (words.length !== 8 || words.some((word) => !Number.isInteger(word) || word < 0 || word > 0xffff)) {
    return null
  }
  return words
}

export function isPrivateOrReservedHostname(rawHostname: string): boolean {
  const hostname = normalizeHostname(rawHostname)
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost")) return true

  const ipv4 = parseIpv4(hostname)
  if (ipv4) {
    const [a, b] = ipv4
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    )
  }

  if (!hostname.includes(":")) return false

  const words = parseIpv6(hostname)
  if (!words) return true
  if (words.every((word) => word === 0)) return true
  if (words.slice(0, 7).every((word) => word === 0) && words[7] === 1) return true
  if ((words[0] & 0xfe00) === 0xfc00) return true
  if ((words[0] & 0xffc0) === 0xfe80) return true
  if ((words[0] & 0xff00) === 0xff00) return true

  const isIpv4Mapped = words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff
  const isIpv4Compatible = words.slice(0, 6).every((word) => word === 0)
  if (isIpv4Mapped || isIpv4Compatible) {
    const embeddedIpv4 = `${words[6] >> 8}.${words[6] & 0xff}.${words[7] >> 8}.${words[7] & 0xff}`
    return isPrivateOrReservedHostname(embeddedIpv4)
  }
  return false
}

function parseApplicationOrigin(env: ImageFetchEnvironment) {
  if (!env.APP_ORIGIN) return null
  let origin: URL
  try {
    origin = new URL(env.APP_ORIGIN)
  } catch {
    throw new ImageSecurityError("INVALID_APP_ORIGIN", "APP_ORIGIN must be a valid absolute URL")
  }

  const isProduction = env.NODE_ENV === "production"
  const hostname = normalizeHostname(origin.hostname)
  const localDevelopmentOrigin = !isProduction && isPrivateOrReservedHostname(hostname)
  if (origin.protocol !== "https:" && !localDevelopmentOrigin) {
    throw new ImageSecurityError("INSECURE_APP_ORIGIN", "APP_ORIGIN must use HTTPS")
  }
  if (origin.username || origin.password) {
    throw new ImageSecurityError("APP_ORIGIN_CREDENTIALS", "APP_ORIGIN cannot contain credentials")
  }
  return origin
}

export function validateImageUrl(input: string, env: ImageFetchEnvironment = process.env) {
  const applicationOrigin = parseApplicationOrigin(env)
  let url: URL
  try {
    if (input.startsWith("/")) {
      if (!applicationOrigin) {
        throw new ImageSecurityError("APP_ORIGIN_REQUIRED", "Relative image URLs require APP_ORIGIN")
      }
      url = new URL(input, applicationOrigin)
    } else {
      url = new URL(input)
    }
  } catch {
    throw new ImageSecurityError("INVALID_URL", "Image URL is invalid")
  }

  if (url.username || url.password) {
    throw new ImageSecurityError("URL_CREDENTIALS", "Image URL credentials are not allowed")
  }

  const hostname = normalizeHostname(url.hostname)
  const isLocalDevelopmentOrigin =
    env.NODE_ENV !== "production" &&
    applicationOrigin !== null &&
    url.origin === applicationOrigin.origin &&
    isPrivateOrReservedHostname(hostname)

  if (url.protocol !== "https:" && !isLocalDevelopmentOrigin) {
    throw new ImageSecurityError("INSECURE_PROTOCOL", "Image URL must use HTTPS")
  }
  if (url.port && url.port !== "443" && !isLocalDevelopmentOrigin) {
    throw new ImageSecurityError("UNEXPECTED_PORT", "Image URL uses an unexpected port")
  }
  if (isPrivateOrReservedHostname(hostname) && !isLocalDevelopmentOrigin) {
    throw new ImageSecurityError("PRIVATE_ADDRESS", "Private and reserved image hosts are not allowed")
  }

  const allowedHosts = parseAllowedHosts(env)
  if (applicationOrigin) allowedHosts.add(normalizeHostname(applicationOrigin.hostname))
  if (!allowedHosts.has(hostname)) {
    throw new ImageSecurityError("HOST_NOT_ALLOWED", "Image host is not allowlisted")
  }

  return url
}

function detectedMimeType(bytes: Uint8Array) {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) return "image/png"
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg"
  }
  const ascii = Buffer.from(bytes.subarray(0, 16)).toString("ascii")
  if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a")) return "image/gif"
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "image/webp"
  if (ascii.slice(4, 8) === "ftyp" && ["avif", "avis"].includes(ascii.slice(8, 12))) {
    return "image/avif"
  }
  return null
}

function validateImageBytes(bytes: Uint8Array, declaredMime: string) {
  const normalizedMime = declaredMime.toLowerCase().split(";", 1)[0].trim()
  if (!ALLOWED_IMAGE_MIME_TYPES.has(normalizedMime)) {
    throw new ImageSecurityError("MIME_NOT_ALLOWED", "Image MIME type is not allowed")
  }
  const detected = detectedMimeType(bytes)
  if (!detected || detected !== normalizedMime) {
    throw new ImageSecurityError("INVALID_SIGNATURE", "Image content does not match its MIME type")
  }
  return normalizedMime
}

function imageDimensions(bytes: Uint8Array, mime: string) {
  const buffer = Buffer.from(bytes)
  if (mime === "image/png" && buffer.length >= 24) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }
  if (mime === "image/gif" && buffer.length >= 10) {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) }
  }
  if (mime === "image/jpeg" && buffer.length >= 4) {
    let offset = 2
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = buffer[offset + 1]
      const length = buffer.readUInt16BE(offset + 2)
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) }
      }
      if (length < 2) break
      offset += 2 + length
    }
  }
  if (mime === "image/webp" && buffer.length >= 30 && buffer.toString("ascii", 12, 16) === "VP8X") {
    const width = 1 + buffer[24] + (buffer[25] << 8) + (buffer[26] << 16)
    const height = 1 + buffer[27] + (buffer[28] << 8) + (buffer[29] << 16)
    return { width, height }
  }
  return null
}

export function inspectVerifiedImageDataUri(input: string, options: {
  minBytes?: number
  minWidth?: number
  minHeight?: number
} = {}) {
  const match = input.match(/^data:([^;,]+);base64,(.+)$/)
  if (!match) throw new ImageSecurityError("INVALID_DATA_URI", "Image data URI is malformed")
  const mimeType = match[1].toLowerCase()
  const bytes = Buffer.from(match[2], "base64")
  validateImageBytes(bytes, mimeType)
  if (bytes.byteLength < (options.minBytes ?? DEFAULT_MIN_IMAGE_BYTES)) {
    throw new ImageSecurityError("IMAGE_TOO_SMALL", "Image response is too small")
  }
  const dimensions = imageDimensions(bytes, mimeType)
  if (!dimensions) throw new ImageSecurityError("IMAGE_DIMENSIONS_INVALID", "Image dimensions could not be read")
  if (
    dimensions.width < (options.minWidth ?? DEFAULT_MIN_IMAGE_WIDTH)
    || dimensions.height < (options.minHeight ?? DEFAULT_MIN_IMAGE_HEIGHT)
  ) {
    throw new ImageSecurityError("IMAGE_DIMENSIONS_TOO_SMALL", "Image dimensions are below the minimum")
  }
  return { mimeType, byteLength: bytes.byteLength, ...dimensions }
}

function decodeDataUri(input: string, maxBytes: number) {
  const match = input.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/)
  if (!match) throw new ImageSecurityError("INVALID_DATA_URI", "Image data URI is malformed")
  const mime = match[1].toLowerCase()
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
    throw new ImageSecurityError("MIME_NOT_ALLOWED", "Image data URI MIME type is not allowed")
  }

  const encoded = match[2].replace(/\s/g, "")
  if (encoded.length > Math.ceil(maxBytes / 3) * 4 + 4) {
    throw new ImageSecurityError("IMAGE_TOO_LARGE", "Image data URI exceeds the size limit")
  }
  const bytes = Buffer.from(encoded, "base64")
  if (bytes.byteLength > maxBytes) {
    throw new ImageSecurityError("IMAGE_TOO_LARGE", "Image data URI exceeds the size limit")
  }
  validateImageBytes(bytes, mime)
  return `data:${mime};base64,${bytes.toString("base64")}`
}

async function readLimitedBody(response: Response, maxBytes: number) {
  const declaredLength = response.headers.get("content-length")
  if (declaredLength && Number(declaredLength) > maxBytes) {
    throw new ImageSecurityError("IMAGE_TOO_LARGE", "Image response exceeds the size limit")
  }
  if (!response.body) throw new ImageSecurityError("EMPTY_BODY", "Image response body is empty")

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel("image-size-limit")
        throw new ImageSecurityError("IMAGE_TOO_LARGE", "Image response exceeds the size limit")
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), total)
}

export async function fetchImageAsDataUri(input: string, options: SecureImageFetchOptions = {}) {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_IMAGE_BYTES
  if (input.startsWith("data:")) return decodeDataUri(input, maxBytes)

  const env = options.env ?? process.env
  const url = validateImageUrl(input, env)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS)

  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      cache: "no-store",
      redirect: "manual",
      signal: controller.signal,
      headers: { Accept: "image/png,image/jpeg,image/gif,image/webp,image/avif" },
    })
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined)
      throw new ImageSecurityError("REDIRECT_REJECTED", "Image redirects are not allowed")
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new ImageSecurityError("IMAGE_FETCH_FAILED", "Image server returned an error", response.status)
    }

    const declaredMime = response.headers.get("content-type") ?? ""
    const bytes = await readLimitedBody(response, maxBytes)
    const mime = validateImageBytes(bytes, declaredMime)
    return `data:${mime};base64,${bytes.toString("base64")}`
  } catch (error) {
    if (controller.signal.aborted) {
      throw new ImageSecurityError("IMAGE_TIMEOUT", "Image download timed out")
    }
    if (error instanceof TypeError) {
      throw new ImageSecurityError("IMAGE_NETWORK_ERROR", "Image server could not be reached")
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchVerifiedImage(input: string, options: SecureImageFetchOptions = {}) {
  const dataUri = await fetchImageAsDataUri(input, options)
  return { dataUri, ...inspectVerifiedImageDataUri(dataUri) }
}

export async function toDataUri(input: string, options: SecureImageFetchOptions = {}) {
  try {
    return await fetchImageAsDataUri(input, options)
  } catch {
    // Export remains available with a controlled no-image fallback. The original
    // untrusted URL is never returned to the renderer.
    return ""
  }
}
