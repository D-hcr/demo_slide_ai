// /lib/export/pptxTemplate.ts
import PptxGenJS from "pptxgenjs"
import type { PresentationElement, Slide, SlideTheme } from "@/types/slide"
import { resolveSlideVisuals, type ResolvedElement, type SlideVisuals } from "@/lib/presentation/theming"
import { THEME_FONTS } from "@/lib/theme/customTheme"

/**
 * The part of a picture that shows in its box, with the focal point and zoom chosen on
 * the canvas: the same as CSS `object-fit: cover` followed by a scale about the centre.
 */
function coverCrop(size: { w: number; h: number }, w: number, h: number, crop: PresentationElement["crop"]) {
  const zoom = crop?.zoom ?? 1
  const scale = Math.max(w / size.w, h / size.h)
  const coverW = size.w * scale
  const coverH = size.h * scale
  return {
    w: coverW * zoom,
    h: coverH * zoom,
    sizing: {
      type: "crop" as const,
      x: ((coverW - w) * (crop?.focalX ?? 0.5) + (w * (1 - 1 / zoom)) / 2) * zoom,
      y: ((coverH - h) * (crop?.focalY ?? 0.5) + (h * (1 - 1 / zoom)) / 2) * zoom,
      w,
      h,
    },
  }
}

function listBullet(style: PresentationElement["listStyle"]) {
  if (style === "none") return {}
  if (style === "number") return { bullet: { type: "number" as const, indent: 21 } }
  const characterCode = style === "circle" ? "25CB" : style === "square" ? "25A0" : undefined
  return { bullet: { indent: 21, ...(characterCode ? { characterCode } : {}) } }
}

type AnySlide = {
  id?: string
  title?: string
  bullets?: string[]
  imageUrl?: string
  imageData?: string
  imagePrompt?: string
  layout?: "text-left" | "image-left" | "full-image" | string
  elements?: PresentationElement[]
  background?: { color?: string; imageUrl?: string }
}

function clampBullets(bullets: unknown): string[] {
  if (!Array.isArray(bullets)) return []
  return bullets.map((bullet) => String(bullet ?? "").trim()).filter(Boolean).slice(0, 10)
}

function hex(input: string | undefined | null, fallback: string) {
  const s = String(input || "").trim()
  const v = s.startsWith("#") ? s.slice(1) : s
  return /^[0-9a-fA-F]{6}$/.test(v) ? v : fallback
}

function fitFontSizeByLength(text: string, base: number, min: number) {
  const n = (text || "").length
  if (n <= 24) return base
  if (n <= 45) return Math.max(min, base - 4)
  if (n <= 70) return Math.max(min, base - 8)
  return min
}

function opacityToPptxTransparency(opacity: number) {
  // pptxgenjs: 0 = opak, 100 = şeffaf
  const clamped = Math.max(0, Math.min(1, opacity))
  return Math.round((1 - clamped) * 100)
}

function normalizeLayoutForExport(s: AnySlide) {
  const layout = (s?.layout as string) || "text-left"
  const hasImage = !!(s?.imageData && s.imageData.startsWith("data:"))
  if (layout === "full-image" && !hasImage) return "text-left"
  if (layout === "image-left" || layout === "text-left" || layout === "full-image") return layout
  return "text-left"
}

// ===============================
// ✅ Image size from data-uri
// ===============================
function getImageSizeFromDataUri(dataUri: string): { w: number; h: number } | null {
  try {
    const base64 = dataUri.split(",")[1] || ""
    const buf = Buffer.from(base64, "base64")

    // PNG: 0x89504E47, width/height at 16..23
    if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
      const w = buf.readUInt32BE(16)
      const h = buf.readUInt32BE(20)
      if (w > 0 && h > 0) return { w, h }
    }

    // JPEG: SOF0/SOF2
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i++
          continue
        }
        const marker = buf[i + 1]
        const len = buf.readUInt16BE(i + 2)
        if (marker === 0xc0 || marker === 0xc2) {
          const h = buf.readUInt16BE(i + 5)
          const w = buf.readUInt16BE(i + 7)
          if (w > 0 && h > 0) return { w, h }
          return null
        }
        if (!len) break
        i += 2 + len
      }
    }

    return null
  } catch {
    return null
  }
}

// ✅ contain: kırpma yok
function fitContain(imgW: number, imgH: number, boxX: number, boxY: number, boxW: number, boxH: number) {
  const s = Math.min(boxW / imgW, boxH / imgH)
  const w = imgW * s
  const h = imgH * s
  const x = boxX + (boxW - w) / 2
  const y = boxY + (boxH - h) / 2
  return { x, y, w, h }
}

// ✅ cover: kutuyu doldurur (crop olabilir)
function fitCover(imgW: number, imgH: number, boxX: number, boxY: number, boxW: number, boxH: number) {
  const s = Math.max(boxW / imgW, boxH / imgH)
  const w = imgW * s
  const h = imgH * s
  const x = boxX + (boxW - w) / 2
  const y = boxY + (boxH - h) / 2
  return { x, y, w, h }
}

/** Slide pixels (1280 wide) to PowerPoint points. */
const PX_TO_PT = 0.75
/** Matches the stacking level of decorations on the canvas and in the PDF. */
const DECORATION_Z = 2

function addCanonicalElements(args: {
  slide: ReturnType<PptxGenJS["addSlide"]>
  visuals: SlideVisuals
  theme: SlideTheme
  width: number
  height: number
  shapes: typeof PptxGenJS.prototype.ShapeType
}) {
  const { slide, theme, shapes } = args
  const inch = args.width / 1280
  const surface = hex(theme.tokens.surface, "FFFFFF")

  const addDecorations = () => {
    for (const item of args.visuals.decorations) {
      slide.addShape(item.radius * 2 >= item.width && item.width === item.height ? shapes.ellipse : shapes.rect, {
        x: item.x * inch, y: item.y * inch, w: item.width * inch, h: item.height * inch,
        fill: { color: hex(item.color, "000000") },
        line: { color: hex(item.color, "000000"), transparency: 100 },
      })
    }
  }

  const elements: ResolvedElement[] = args.visuals.elements.filter((element) => !element.collapsed).sort((left, right) => left.zIndex - right.zIndex)
  // PowerPoint stacks in insertion order: full-bleed pictures and overlays (below z 2) must not cover decorations.
  let decorationIndex = elements.findIndex((element) => element.zIndex >= DECORATION_Z)
  if (decorationIndex < 0) decorationIndex = elements.length
  for (const [index, element] of elements.entries()) {
    if (index === decorationIndex) addDecorations()
    const x = element.x * args.width
    const y = element.y * args.height
    const w = element.width * args.width
    const h = element.height * args.height
    const round = (element.radius ?? 0) > 0
    const rectRadius = round ? Math.min(0.5, ((element.radius ?? 0) * inch) / Math.max(0.01, Math.min(w, h))) : undefined
    const outline = element.border?.edge === "all"
      ? { color: hex(element.border.color, "000000"), width: element.border.width * PX_TO_PT }
      : { color: "FFFFFF", transparency: 100 }
    const topRule = () => {
      if (element.border?.edge !== "top") return
      slide.addShape(shapes.rect, {
        x, y, w, h: element.border.width * inch,
        fill: { color: hex(element.border.color, "000000") },
        line: { color: hex(element.border.color, "000000"), transparency: 100 },
      })
    }

    if (element.type === "shape") {
      slide.addShape(round ? shapes.roundRect : shapes.rect, {
        x, y, w, h,
        rotate: element.rotation,
        rectRadius,
        fill: {
          color: hex(element.backgroundColor, surface),
          transparency: opacityToPptxTransparency(element.opacity),
        },
        line: outline,
      })
      topRule()
      continue
    }

    if (element.type === "image") {
      if (element.imageUrl?.startsWith("data:")) {
        // pptxgenjs crops relative to the size given here, so it must keep the picture's aspect ratio.
        const size = getImageSizeFromDataUri(element.imageUrl) ?? { w: 16, h: 9 }
        const fit = element.crop?.objectFit === "contain"
          ? fitContain(size.w, size.h, x, y, w, h)
          : { x, y, w, h: (w * size.h) / size.w }
        slide.addImage({
          data: element.imageUrl,
          x: fit.x, y: fit.y, w: fit.w, h: fit.h,
          rotate: element.rotation,
          transparency: opacityToPptxTransparency(element.opacity),
          ...(element.crop?.objectFit === "contain" ? {} : coverCrop(size, w, h, element.crop)),
        })
        if (element.border) {
          slide.addShape(shapes.rect, { x, y, w, h, fill: { color: "FFFFFF", transparency: 100 }, line: outline })
        }
      } else {
        slide.addShape(round ? shapes.roundRect : shapes.rect, {
          x, y, w, h, rectRadius,
          fill: { color: hex(theme.tokens.accentSoft, "E2E8F0") },
          line: { color: hex(theme.tokens.accentSoft, "E2E8F0"), transparency: 100 },
        })
        // A cover keeps a plain backdrop; a chosen placeholder keeps a small mark.
        if (element.width >= 0.99 && element.height >= 0.99) continue
        const art = Math.min(w * 0.28, h * 0.35, 1)
        const cx = x + w / 2
        const cy = y + h / 2
        slide.addShape(shapes.ellipse, {
          x: cx + art * 0.1, y: cy - art * 0.45, w: art * 0.28, h: art * 0.28,
          fill: { color: hex(theme.tokens.accentSecondary, "94A3B8") },
        })
        slide.addShape(shapes.triangle, {
          x: cx - art / 2, y: cy - art * 0.25, w: art, h: art * 0.6,
          fill: { color: hex(theme.tokens.accent, "2563EB") },
        })
      }
      continue
    }

    const color = hex(element.color, hex(theme.tokens.primaryText, "111111"))
    // A font chosen for one element in the inspector wins over the theme's.
    const chosen = element.fontFamily !== theme.tokens.headingFont && element.fontFamily !== theme.tokens.bodyFont
      ? Object.values(THEME_FONTS).find((font) => font.css === element.fontFamily)
      : undefined
    const face = element.type === "text" && element.role === "title"
      ? chosen?.heading ?? theme.headingFont
      : chosen?.body ?? theme.bodyFont
    const options = {
      x, y, w, h,
      rotate: element.rotation,
      fontFace: face ?? "Arial",
      fontSize: (element.fontSize ?? 28) * PX_TO_PT,
      ...(element.letterSpacing ? { charSpacing: element.letterSpacing * (element.fontSize ?? 28) * PX_TO_PT } : {}),
      bold: (element.fontWeight ?? 500) >= 600,
      italic: element.italic ?? false,
      ...(element.underline ? { underline: { style: "sng" as const } } : {}),
      ...(element.highlightColor ? { highlight: hex(element.highlightColor, "FFF59D") } : {}),
      color,
      align: element.alignment ?? "left",
      margin: (element.padding ?? 0) * PX_TO_PT,
      transparency: opacityToPptxTransparency(element.opacity),
      valign: "top" as const,
      fit: "shrink" as const,
      lineSpacingMultiple: Math.max(0.8, (element.lineHeight ?? 1.2) * 0.85),
    }
    if (element.backgroundColor) {
      slide.addShape(round ? shapes.roundRect : shapes.rect, {
        x, y, w, h, rectRadius,
        fill: { color: hex(element.backgroundColor, surface) },
        line: outline,
      })
      topRule()
    } else if (element.border?.width) {
      slide.addShape(round ? shapes.roundRect : shapes.rect, { x, y, w, h, rectRadius, fill: { color: "FFFFFF", transparency: 100 }, line: outline })
      topRule()
    }
    if (element.type === "list") {
      slide.addText((element.items ?? []).map((item, index, all) => ({
        text: item,
        options: {
          ...listBullet(element.listStyle),
          breakLine: index < all.length - 1,
          paraSpaceAfter: (element.itemGap ?? 0) * PX_TO_PT,
        },
      })), options)
    } else {
      slide.addText(element.text ?? "", options)
    }
  }
  if (decorationIndex === elements.length) addDecorations()
}

export async function buildPptxBuffer(args: {
  slides: AnySlide[]
  theme: SlideTheme
  deckTitle: string
}) {
  const pptx = new PptxGenJS()
  pptx.layout = "LAYOUT_WIDE"

  const W = 13.333
  const H = 7.5

  const bg = hex(args.theme.palette.background, "FFFFFF")
  const fg = hex(args.theme.palette.foreground, "111111")
  const muted = hex(args.theme.palette?.muted ?? "64748b", "64748b")

  const allowOverlay = args.theme.exportRules?.pptx?.allowOverlay !== false
  const overlayEnabled = allowOverlay && !!(args.theme.overlay?.enabled || args.theme.imageStyle?.overlayOnImage)
  const overlayColor = hex(args.theme.overlay?.color ?? "#000000", "000000")
  const overlayOpacity = typeof args.theme.overlay?.opacity === "number" ? args.theme.overlay.opacity : 0.55

  for (let idx = 0; idx < args.slides.length; idx++) {
    const s = args.slides[idx]
    const slide = pptx.addSlide()

    slide.background = { color: hex(s.background?.color, bg) }

    if (s.elements?.length) {
      const unavailableImages = new Set(s.elements
        .filter((element) => element.type === "image" && !element.imageUrl?.startsWith("data:") && !element.imageFallback)
        .map((element) => element.id))
      const visuals = resolveSlideVisuals(
        { ...s, title: s.title ?? "", bullets: s.bullets ?? [] } as Slide,
        args.theme,
        { unavailableImages },
      )
      slide.background = { color: hex(visuals.backgroundColor, bg) }
      addCanonicalElements({ slide, visuals, theme: args.theme, width: W, height: H, shapes: pptx.ShapeType })
      continue
    }

    const title = String(s?.title ?? "").trim() || "Slide Title"
    const bullets = clampBullets(s?.bullets)
    const layout = normalizeLayoutForExport(s)
    const titleSize = fitFontSizeByLength(title, 36, 24)

    // accent bar + meta
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.85,
      y: 0.5,
      w: 1.0,
      h: 0.12,
      fill: { color: bg }, // ✅ slide background
      line: { color: bg, transparency: 100 },
    })

    slide.addText(`Slide ${idx + 1}`, {
      x: 1.95,
      y: 0.44,
      w: 2.5,
      h: 0.35,
      fontFace: "Arial",
      fontSize: 12,
      color: fg,
      transparency: 45,
    })

    const dataUri = s?.imageData && s.imageData.startsWith("data:") ? s.imageData : null

    // =========================
    // FULL IMAGE (cover)
    // =========================
    if (layout === "full-image") {
      if (dataUri) {
        const size = getImageSizeFromDataUri(dataUri)
        if (size) {
          const r = fitCover(size.w, size.h, 0, 0, W, H)
          slide.addImage({ data: dataUri, x: r.x, y: r.y, w: r.w, h: r.h })
        } else {
          slide.addImage({ data: dataUri, x: 0, y: 0, w: W, h: H })
        }
      }

      if (overlayEnabled) {
        slide.addShape(pptx.ShapeType.rect, {
          x: 0,
          y: 0,
          w: W,
          h: H,
          fill: { color: overlayColor, transparency: opacityToPptxTransparency(overlayOpacity) },
          line: { color: overlayColor, transparency: 100 },
        })
      }

      slide.addText(title, {
        x: 0.95,
        y: 1.25,
        w: W - 1.9,
        h: 1.0,
        fontFace: "Arial",
        fontSize: titleSize,
        bold: true,
        color: "FFFFFF",
      })

      const bulletText = bullets.length ? bullets.map((b) => `• ${b}`).join("\n") : ""
      slide.addText(bulletText, {
        x: 1.05,
        y: 2.35,
        w: W - 2.1,
        h: H - 3.1,
        fontFace: "Arial",
        fontSize: 20,
        color: "FFFFFF",
        lineSpacingMultiple: 1.2,
      })

      slide.addText("Slide AI", {
        x: W - 2.0,
        y: H - 0.45,
        w: 1.8,
        h: 0.3,
        fontFace: "Arial",
        fontSize: 10,
        color: "FFFFFF",
        transparency: 60,
        align: "right",
      })

      continue
    }

    // =========================
    // STANDARD layouts
    // =========================
    slide.addText(title, {
      x: 0.85,
      y: 0.85,
      w: W - 1.7,
      h: 0.9,
      fontFace: "Arial",
      fontSize: titleSize,
      bold: true,
      color: fg,
    })

    const leftIsImage = layout === "image-left"
    const imgW = 5.1
    const imgH = 4.9
    const imgX = leftIsImage ? 0.85 : W - 0.85 - imgW
    const imgY = 2.0

    const textX = leftIsImage ? 0.85 + imgW + 0.6 : 0.85
    const textW = leftIsImage ? W - textX - 0.85 : W - 0.85 - imgW - 0.6 - 0.85

    // image card bg
    slide.addShape(pptx.ShapeType.roundRect, {
      x: imgX,
      y: imgY,
      w: imgW,
      h: imgH,
      fill: { color: "FFFFFF", transparency: 100 },
      line: { color: "FFFFFF", transparency: 100},
    })

    if (dataUri) {
      const size = getImageSizeFromDataUri(dataUri)
      if (size) {
        const r = fitContain(size.w, size.h, imgX, imgY, imgW, imgH)
        slide.addImage({ data: dataUri, x: r.x, y: r.y, w: r.w, h: r.h })
      } else {
        // fallback
        slide.addImage({ data: dataUri, x: imgX, y: imgY, w: imgW, h: imgH })
      }
    } else {
      slide.addText("Görsel yok", {
        x: imgX,
        y: imgY + imgH / 2 - 0.2,
        w: imgW,
        h: 0.4,
        align: "center",
        fontFace: "Arial",
        fontSize: 14,
        color: muted,
      })
    }

    const bulletText = bullets.length ? bullets.map((b) => `• ${b}`).join("\n") : "• Bullet text"
    slide.addText(bulletText, {
      x: textX,
      y: 2.05,
      w: textW,
      h: H - 2.5,
      fontFace: "Arial",
      fontSize: 20,
      color: fg,
      lineSpacingMultiple: 1.18,
    })

    slide.addText("Slide AI", {
      x: W - 2.0,
      y: H - 0.45,
      w: 1.8,
      h: 0.3,
      fontFace: "Arial",
      fontSize: 10,
      color: fg,
      transparency: 60,
      align: "right",
    })
  }

  const out = await pptx.write({ outputType: "nodebuffer" })
  if (typeof out === "string") return Buffer.from(out)
  if (out instanceof ArrayBuffer) return Buffer.from(out)
  if (out instanceof Uint8Array) return Buffer.from(out.buffer, out.byteOffset, out.byteLength)
  throw new Error("PPTX generation returned an unsupported output type")
}
