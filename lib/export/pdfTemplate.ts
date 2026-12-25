import type { Slide, SlideTheme } from "@/types/slide"
import { PRESENTATION_HEIGHT, PRESENTATION_WIDTH } from "@/lib/presentation/canonical"
import { borderCss, resolveSlideVisuals, type ResolvedElement } from "@/lib/presentation/theming"

type ExportTheme = SlideTheme & {
  exportBackground?: string
  exportText?: string
  exportAccent?: string
}

type PdfSlide = Partial<Omit<Slide, "layout">> & { layout?: string }

function escapeHtml(input: string) {
  return String(input ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;")
}

function escapeAttr(input: string) {
  // HTML attribute içinde güvenli kullanım için basit kaçış
  return escapeHtml(input).replaceAll("`", "&#096;")
}

function cssGradient(theme: SlideTheme) {
  const g = theme.gradient
  if (!g?.enabled) return ""
  const from = g.from
  const to = g.to

  switch (g.direction) {
    case "bottom-top":
      return `linear-gradient(0deg, ${from}, ${to})`
    case "left-right":
      return `linear-gradient(90deg, ${from}, ${to})`
    case "right-left":
      return `linear-gradient(270deg, ${from}, ${to})`
    case "top-bottom":
    default:
      return `linear-gradient(180deg, ${from}, ${to})`
  }
}

const FALLBACK_ART = (theme: SlideTheme) => `<svg viewBox="0 0 160 110" style="width:28%;max-width:96px"><rect x="8" y="10" width="144" height="90" rx="${Math.min(16, theme.tokens.radius)}" fill="${theme.tokens.surfaceElevated}"/><circle cx="116" cy="36" r="12" fill="${theme.tokens.accentSecondary}"/><path d="M22 88 L62 42 L92 76 L108 60 L138 88 Z" fill="${theme.tokens.accent}"/></svg>`

/** Escaped inline CSS from a property map; font stacks contain quotes. */
function inlineStyle(entries: Record<string, string | number | undefined>) {
  return Object.entries(entries)
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([key, value]) => `${key}:${escapeAttr(String(value))}`)
    .join(";")
}

function elementHtml(element: ResolvedElement, theme: SlideTheme) {
  const border = borderCss(element.border) as { border?: string; borderTop?: string }
  const box = {
    left: `${element.x * PRESENTATION_WIDTH}px`,
    top: `${element.y * PRESENTATION_HEIGHT}px`,
    width: `${element.width * PRESENTATION_WIDTH}px`,
    height: `${element.height * PRESENTATION_HEIGHT}px`,
    "z-index": element.zIndex,
    transform: `rotate(${element.rotation}deg)`,
    opacity: element.opacity,
    background: element.backgroundColor,
    "border-radius": `${element.radius ?? 0}px`,
    border: border.border,
    "border-top": border.borderTop,
    "box-shadow": element.shadow === "none" ? undefined : element.shadow,
  }
  if (element.type === "shape") return `<div class="element" style="${inlineStyle(box)}"></div>`
  if (element.type === "image") {
    if (!element.imageUrl) {
      // A cover keeps a plain backdrop; a chosen placeholder keeps a small mark.
      const art = element.width >= 0.99 && element.height >= 0.99 ? "" : FALLBACK_ART(theme)
      return `<div class="element imageFallback" style="${inlineStyle({ ...box, background: theme.tokens.accentSoft })}">${art}</div>`
    }
    const crop = element.crop
    return `<div class="element imageElement" style="${inlineStyle(box)}"><img src="${escapeAttr(element.imageUrl)}" alt="${escapeAttr(element.altText ?? "")}" style="object-fit:${crop?.objectFit ?? "cover"};object-position:${(crop?.focalX ?? 0.5) * 100}% ${(crop?.focalY ?? 0.5) * 100}%;transform:scale(${crop?.zoom ?? 1})" /></div>`
  }
  const style = inlineStyle({
    ...box,
    "font-family": element.fontFamily,
    "font-size": `${element.fontSize ?? 28}px`,
    "font-weight": element.fontWeight,
    "line-height": element.lineHeight,
    "letter-spacing": element.letterSpacing ? `${element.letterSpacing}em` : undefined,
    "font-style": element.italic ? "italic" : undefined,
    "text-decoration": element.underline ? "underline" : undefined,
    color: element.color,
    "text-align": element.alignment ?? "left",
    padding: `${element.padding ?? 0}px`,
  })
  const highlight = (html: string) => element.highlightColor
    ? `<span style="${inlineStyle({ "background-color": element.highlightColor, "box-decoration-break": "clone", "-webkit-box-decoration-break": "clone" })}">${html}</span>`
    : html
  if (element.type === "list") {
    const items = (element.items ?? [])
      .map((item) => `<li style="${inlineStyle({ color: element.bulletColor, "margin-bottom": `${element.itemGap ?? 0}px` })}"><span style="${inlineStyle({ color: element.color })}">${highlight(escapeHtml(item))}</span></li>`)
      .join("")
    const listStyle = element.listStyle ?? "disc"
    const tag = listStyle === "number" ? "ol" : "ul"
    const type = listStyle === "number" ? "decimal" : listStyle
    return `<div class="element" style="${style}"><${tag} class="canonicalList" style="${inlineStyle({ "list-style": type })}">${items}</${tag}></div>`
  }
  const clamp = element.maxLines
    ? ` style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${element.maxLines};overflow:hidden"`
    : ""
  return `<div class="element canonicalText" style="${style}"><div${clamp}>${highlight(escapeHtml(element.text ?? ""))}</div></div>`
}

function canonicalSlideHtml(slide: PdfSlide, theme: SlideTheme) {
  const unavailableImages = new Set((slide.elements ?? [])
    .filter((element) => element.type === "image" && !element.imageUrl && !element.imageFallback)
    .map((element) => element.id))
  const visuals = resolveSlideVisuals(
    { ...slide, title: slide.title ?? "", bullets: slide.bullets ?? [] } as Slide,
    theme,
    { unavailableImages },
  )
  const decorations = visuals.decorations.map((item) => `<div class="element" style="${inlineStyle({
    left: `${item.x}px`, top: `${item.y}px`, width: `${item.width}px`, height: `${item.height}px`,
    background: item.color, "border-radius": `${item.radius}px`, "z-index": 2,
  })}"></div>`).join("")
  const elements = visuals.elements
    .filter((element) => !element.collapsed)
    .sort((left, right) => left.zIndex - right.zIndex)
    .map((element) => elementHtml(element, theme))
    .join("")
  return `<section class="slide canonicalSlide" style="${inlineStyle({ background: visuals.background })}">${decorations}${elements}</section>`
}

export function buildSlidesHtml(slides: PdfSlide[], theme: ExportTheme) {
  const bg = theme.palette?.background ?? theme.exportBackground ?? "#ffffff"
  const fg = theme.palette?.foreground ?? theme.exportText ?? "#111111"
  const accent = theme.palette?.accent ?? theme.exportAccent ?? "#2563eb"

  const overlayEnabled = !!(theme.overlay?.enabled || theme.imageStyle?.overlayOnImage)
  const overlayColor = theme.overlay?.color ?? "#000000"
  const overlayOpacity = typeof theme.overlay?.opacity === "number" ? theme.overlay.opacity : 0.45

  const g = cssGradient(theme)
  const radius = theme.imageStyle?.radius ?? 20
  const shadowCss = theme.imageStyle?.shadow ? "0 18px 50px rgba(0,0,0,0.25)" : "none"

  const slideSections = slides
    .map((s, idx) => {
      if (s.elements?.length) return canonicalSlideHtml(s, theme)
      const title = escapeHtml(s?.title ?? "")
      const bullets = Array.isArray(s?.bullets) ? s.bullets : []
      const imageUrl = typeof s?.imageUrl === "string" ? s.imageUrl : ""
      const layout = (s?.layout as string) || "text-left"

      const bulletsLis = bullets
        .filter(Boolean)
        .map((b: string) => `<li>${escapeHtml(b)}</li>`)
        .join("")

      // FULL IMAGE
      if (layout === "full-image") {
        const bgEl = imageUrl
          ? `<div class="bgCover" style="background-image:url('${escapeAttr(imageUrl)}')"></div>`
          : `<div class="bgPlaceholder"></div>`

        const overlayEl = overlayEnabled ? `<div class="overlay"></div>` : ``

        return `
          <section class="slide fullImage">
            ${bgEl}
            ${overlayEl}

            <div class="inner">
              <div class="topBar">
                <div class="accent"></div>
                <div class="meta">Slide ${idx + 1}</div>
              </div>

              <h1 class="title">${title || "Slide Title"}</h1>

              ${bulletsLis ? `<ul class="bullets">${bulletsLis}</ul>` : ""}

              <div class="footer">Slide AI</div>
            </div>
          </section>
        `
      }

      const leftIsImage = layout === "image-left"

      const textBlock = `
        <div class="textCol">
          <div class="topBar">
            <div class="accent"></div>
            <div class="meta">Slide ${idx + 1}</div>
          </div>

          <h1 class="title">${title || "Slide Title"}</h1>

          ${
            bulletsLis
              ? `<ul class="bullets">${bulletsLis}</ul>`
              : `<div class="emptyHint">Bu slaytta madde yok.</div>`
          }
        </div>
      `
      const imageBlock = imageUrl
        ? `<div class="imgCol">
            <div class="imgWrap hasImg">
              <img class="img" src="${escapeAttr(imageUrl)}" />
            </div>
          </div>`
        : `<div class="imgCol placeholder">
            <div class="imgWrap phBox">
              <div class="phTitle">Görsel yok</div>
              <div class="phSub">ImagePrompt ekleyip “Regenerate Image” yapabilirsin.</div>
            </div>
          </div>`


      return `
        <section class="slide">
          <div class="grid">
            ${leftIsImage ? imageBlock : textBlock}
            ${leftIsImage ? textBlock : imageBlock}
          </div>
          <div class="footer">Slide AI</div>
        </section>
      `
    })
    .join("")

  return `
  <html>
    <head>
      <meta charset="utf-8" />
      <style>
        @page { size: 1280px 720px; margin: 0; }
        html, body { margin: 0; padding: 0; }
        body {
          font-family: Inter, system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
          background: #000;
        }

        .slide {
          width: 1280px;
          height: 720px;
          box-sizing: border-box;
          padding: 64px 72px;
          position: relative;
          page-break-after: always;
          break-after: page;
          background: ${g ? g : bg};
          color: ${fg};
          overflow: hidden;
        }
        .canonicalSlide { padding: 0; }
        .element { position: absolute; box-sizing: border-box; overflow: hidden; }
        .canonicalText { white-space: pre-wrap; overflow-wrap: normal; word-break: normal; hyphens: none; }
        .canonicalList { margin: 0; padding-left: 28px; list-style: disc; }
        .canonicalList li { overflow-wrap: normal; word-break: normal; }
        .imageElement img { width: 100%; height: 100%; display: block; }
        .imageFallback { display:flex; align-items:center; justify-content:center; }

        .topBar {
          display:flex;
          align-items:center;
          gap: 14px;
          margin-bottom: 18px;
        }
        .accent {
          width: 56px;
          height: 10px;
          border-radius: 999px;
          background: ${accent};
        }
        .meta {
          font-size: 14px;
          opacity: 0.55;
          letter-spacing: 0.2px;
        }

        .title {
          font-size: 54px;
          font-weight: 800;
          margin: 0 0 22px 0;
          line-height: 1.08;
        }

        .grid {
          display: flex;
          gap: 44px;
          height: 100%;
        }

        .textCol { flex: 1; min-width: 0; }

        .bullets {
          margin: 0;
          padding-left: 26px;
          font-size: 30px;
          line-height: 1.35;
        }
        .bullets li { margin: 10px 0; }
        .bullets li::marker { color: ${accent}; }

        .emptyHint { margin-top: 18px; font-size: 18px; opacity: 0.55; }

        .imgCol {
          width: 40%;
          height: 100%;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .imgWrap{
          width: 100%;
          height: 78%;
          border-radius: ${radius}px;
          overflow: hidden;
          display:flex;
          align-items:center;
          justify-content:center;
          box-sizing: border-box;
        }

        .imgWrap.hasImg{
          background: transparent;
          border: none;
        }

        .img {
          width: 100%;
          height: 100%;
          object-fit: contain; /* cover yerine contain */
          border-radius: ${theme.imageStyle?.radius ?? 20}px;
          ${theme.imageStyle?.shadow ? "box-shadow: 0 18px 50px rgba(0,0,0,0.25);" : "box-shadow: none;"}
        }

        .imgCover {
          width: 100%;
          height: 78%;
          border-radius: ${radius}px;
          box-shadow: ${shadowCss};
          background-size: cover;
          background-position: center;
          background-repeat: no-repeat;
          /* bazı render’larda daha stabil olsun */
          transform: translateZ(0);
        }

        .imgCol.placeholder .phBox{
          width: 100%;
          height: 78%;
          border-radius: ${radius}px;
          background: rgba(0,0,0,0.06);
          border: 1px dashed rgba(0,0,0,0.22);
          display:flex;
          flex-direction:column;
          align-items:center;
          justify-content:center;
          text-align:center;
          padding: 26px;
          box-sizing:border-box;
        }
        .phTitle{ font-size: 20px; font-weight: 700; opacity: 0.75; margin-bottom: 8px;}
        .phSub{ font-size: 14px; opacity: 0.6; line-height: 1.4; max-width: 320px;}

        /* FULL IMAGE */
        .fullImage { padding: 0; background: ${g ? g : bg}; }
        .fullImage .bgCover,
        .fullImage .bgPlaceholder {
          position: absolute;
          inset: 0;
          width: 1280px;
          height: 720px;
        }
        .fullImage .bgCover {
          background-size: cover;
          background-position: center;
          background-repeat: no-repeat;
          transform: translateZ(0);
        }
        .fullImage .bgPlaceholder {
          background: ${g ? g : `linear-gradient(135deg, rgba(0,0,0,0.10), rgba(0,0,0,0.25))`};
        }
        .fullImage .overlay {
          position: absolute;
          inset: 0;
          background: ${overlayColor};
          opacity: ${overlayOpacity};
        }

        .fullImage .inner {
          position: relative;
          padding: 64px 72px;
          height: 100%;
          width: 100%;
          box-sizing: border-box;
          color: #fff;
        }

        .fullImage .title,
        .fullImage .bullets { color: #fff; }
        .fullImage .meta { color: rgba(255,255,255,0.75); }

        .footer {
          position: absolute;
          bottom: 18px;
          right: 24px;
          font-size: 12px;
          opacity: 0.35;
        }
      </style>
    </head>

    <body>
      ${slideSections}
    </body>
  </html>
  `
}
