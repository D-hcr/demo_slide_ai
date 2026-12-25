/** Accepts what people paste: #abc, #aabbcc, rgb(1, 2, 3) or "1, 2, 3". Returns #aabbcc or null. */
export function parseColor(input: string): string | null {
  const value = input.trim().toLowerCase()
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value)
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((digit) => digit + digit).join("") : hex[1]
    return `#${digits}`
  }
  const rgb = /^(?:rgb\()?\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*\)?$/.exec(value)
  if (!rgb) return null
  const channels = rgb.slice(1).map(Number)
  if (channels.some((channel) => channel > 255)) return null
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`
}

export function rgbText(hex: string) {
  const value = parseColor(hex)
  if (!value) return ""
  const number = parseInt(value.slice(1), 16)
  return `rgb(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255})`
}
