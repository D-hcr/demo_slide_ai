import { getThemeByName } from "@/lib/slideThemes"
import type { CustomTheme, CustomThemeInput, SlideTheme, ThemeFont } from "@/types/slide"

export const THEME_FONTS: Record<ThemeFont, { label: string; css: string; heading: string; body: string }> = {
  sans: { label: "Modern sans", css: "Inter, 'Segoe UI', Roboto, 'Noto Sans', 'Liberation Sans', Arial, sans-serif", heading: "Segoe UI", body: "Segoe UI" },
  serif: { label: "Serif", css: "Georgia, 'Noto Serif', 'Liberation Serif', 'Times New Roman', serif", heading: "Georgia", body: "Georgia" },
  rounded: { label: "Yuvarlak", css: "'Trebuchet MS', Ubuntu, 'DejaVu Sans', Verdana, sans-serif", heading: "Trebuchet MS", body: "Verdana" },
  office: { label: "Ofis", css: "Calibri, Carlito, 'Liberation Sans Narrow', 'Liberation Sans', Arial, sans-serif", heading: "Calibri", body: "Calibri" },
  tech: { label: "Teknoloji", css: "'Ubuntu Sans', 'Segoe UI', Inter, 'Noto Sans', sans-serif", heading: "Segoe UI", body: "Segoe UI" },
  grotesk: { label: "Grotesk", css: "'Helvetica Neue', Helvetica, 'Nimbus Sans', 'Liberation Sans', Arial, sans-serif", heading: "Helvetica", body: "Helvetica" },
}

export const THEME_FONT_KEYS = Object.keys(THEME_FONTS) as ThemeFont[]

const SHADOWS = {
  none: null,
  soft: { box: "0 6px 18px", alpha: 0.14 },
  strong: { box: "0 18px 44px", alpha: 0.3 },
} as const

export const DEFAULT_CUSTOM_THEME: CustomThemeInput = {
  name: "Benim temam",
  colors: {
    canvas: "#fbfaf6",
    surface: "#ffffff",
    primaryText: "#14213d",
    secondaryText: "#33415c",
    accent: "#2563eb",
    accentSoft: "#dbe6ff",
    accent2: "#db2777",
    accent3: "#0d9488",
    shadow: "#0f172a",
    highlight: "#fde68a",
    border: "#c7d2e8",
    card: "#eef2fb",
    success: "#15803d",
    warning: "#a16207",
    danger: "#b91c1c",
  },
  typography: {
    headingFont: "sans",
    bodyFont: "sans",
    titleSize: 48,
    subtitleSize: 24,
    bodySize: 24,
    lineHeight: 1.35,
    fontWeight: 800,
    letterSpacing: 0,
  },
  style: {
    cardRadius: 16,
    borderRadius: 18,
    shadow: "soft",
    spacing: 20,
    imageFrame: "none",
    accentBar: "bar",
    divider: "none",
  },
}

function channels(hex: string) {
  const value = parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function shadowCss(strength: keyof typeof SHADOWS, color: string) {
  const preset = SHADOWS[strength]
  return preset ? `${preset.box} rgba(${channels(color).join(",")},${preset.alpha})` : "none"
}

function mix(a: string, b: string, weight: number) {
  const [left, right] = [channels(a), channels(b)]
  return `#${left.map((channel, index) => Math.round(channel * (1 - weight) + right[index] * weight).toString(16).padStart(2, "0")).join("")}`
}

function luminance(hex: string) {
  const [r, g, b] = channels(hex).map((channel) => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((left, right) => right - left)
  return (light + 0.05) / (dark + 0.05)
}

/** The text/background pairs a slide really draws, with the WCAG minimum for each. */
export function themeContrast(colors: CustomTheme["colors"]) {
  return ([
    ["Ana metin / tuval", colors.primaryText, colors.canvas, 4.5],
    ["İkincil metin / tuval", colors.secondaryText, colors.canvas, 4.5],
    ["Ana metin / kart", colors.primaryText, colors.card, 4.5],
    ["İkincil metin / kart", colors.secondaryText, colors.card, 4.5],
    ["Vurgu / tuval", colors.accent, colors.canvas, 3],
  ] as const).map(([label, foreground, background, minimum]) => {
    const ratio = contrastRatio(foreground, background)
    return { label, ratio: Math.round(ratio * 100) / 100, minimum, ok: ratio >= minimum }
  })
}

/** Turns a user's choices into the same theme shape the built-in themes use. */
export function buildSlideTheme(custom: CustomThemeInput, baseName?: string): SlideTheme {
  const { colors, typography, style } = custom
  const base = getThemeByName(baseName)
  const heading = THEME_FONTS[typography.headingFont]
  const body = THEME_FONTS[typography.bodyFont]
  const shadow = shadowCss(style.shadow, colors.shadow ?? "#0f172a")
  const frame = style.imageFrame === "none" ? 0 : style.imageFrame === "thin" ? 2 : 10
  const tokens: SlideTheme["tokens"] = {
    canvasBackground: colors.canvas,
    surface: colors.card,
    surfaceElevated: colors.surface,
    primaryText: colors.primaryText,
    secondaryText: colors.secondaryText,
    mutedText: colors.secondaryText,
    accent: colors.accent,
    accentSecondary: colors.accent2 ?? mix(colors.accent, colors.canvas, 0.45),
    ...(colors.accent3 ? { accentTertiary: colors.accent3 } : {}),
    ...(colors.highlight ? { highlight: colors.highlight } : {}),
    accentSoft: colors.accentSoft,
    border: colors.border,
    shadow,
    headingFont: heading.css,
    bodyFont: body.css,
    headingScale: 1,
    bodyScale: 1,
    headingWeight: typography.fontWeight,
    lineHeight: typography.lineHeight,
    radius: style.cardRadius,
    spacing: style.spacing,
    card: { borderWidth: 1, borderEdge: "all" },
    decoration: style.accentBar,
    divider: style.divider,
    letterSpacing: typography.letterSpacing,
    sizes: { title: typography.titleSize, subtitle: typography.subtitleSize, body: typography.bodySize },
    imageTreatment: {
      radius: style.borderRadius,
      borderWidth: frame,
      borderColor: style.imageFrame === "thick" ? colors.surface : colors.border,
      shadow,
    },
  }
  return {
    ...base,
    headingFont: heading.heading,
    bodyFont: body.body,
    spacing: { safeMargin: 48, gap: style.spacing },
    palette: { background: colors.canvas, foreground: colors.primaryText, accent: colors.accent, muted: colors.secondaryText },
    gradient: { enabled: false, direction: "top-bottom", from: colors.canvas, to: colors.canvas },
    // White text sits on this over full-image slides, so it stays dark in every theme.
    overlay: { enabled: true, color: "#0b1020", opacity: 0.72 },
    imageStyle: { radius: style.borderRadius, shadow: style.shadow !== "none", overlayOnImage: false },
    tokens,
  }
}

/** The one theme a deck is drawn with: canvas, thumbnails, PDF and PPTX all call this. */
export function resolveDeckTheme(deck: { themeName?: string | null; customTheme?: CustomTheme }): SlideTheme {
  return deck.customTheme
    ? buildSlideTheme(deck.customTheme, deck.themeName ?? undefined)
    : getThemeByName(deck.themeName ?? "Default")
}

export function deckThemeLabel(deck: { themeName?: string | null; customTheme?: CustomTheme }) {
  return deck.customTheme?.name ?? getThemeByName(deck.themeName ?? "Default").name
}

/** A built-in theme expressed as editable values, the starting point of a new palette. */
export function themeInputFrom(theme: SlideTheme, name: string): CustomThemeInput {
  const tokens = theme.tokens
  const hex = (value: string | undefined, fallback: string) => /^#[0-9a-fA-F]{6}$/.test(value ?? "") ? value! : fallback
  const font = (css: string): ThemeFont => THEME_FONT_KEYS.find((key) => THEME_FONTS[key].css === css) ?? "sans"
  const base = DEFAULT_CUSTOM_THEME
  return {
    name,
    colors: {
      ...base.colors,
      canvas: hex(tokens.canvasBackground, base.colors.canvas),
      surface: hex(tokens.surfaceElevated, base.colors.surface),
      card: hex(tokens.surface, base.colors.card),
      primaryText: hex(tokens.primaryText, base.colors.primaryText),
      secondaryText: hex(tokens.secondaryText, base.colors.secondaryText),
      accent: hex(tokens.accent, base.colors.accent),
      accent2: hex(tokens.accentSecondary, base.colors.accent2!),
      accent3: hex(tokens.accentTertiary ?? tokens.primaryText, base.colors.accent3!),
      accentSoft: hex(tokens.accentSoft, base.colors.accentSoft),
      border: hex(tokens.border, base.colors.border),
      highlight: hex(tokens.highlight, base.colors.highlight!),
    },
    typography: {
      ...base.typography,
      headingFont: font(tokens.headingFont),
      bodyFont: font(tokens.bodyFont),
      lineHeight: Math.min(1.8, Math.max(1.1, tokens.lineHeight)),
      fontWeight: Math.round(tokens.headingWeight / 100) * 100,
    },
    style: {
      ...base.style,
      cardRadius: Math.min(40, Math.round(tokens.radius)),
      borderRadius: Math.min(48, Math.round(tokens.imageTreatment.radius)),
      spacing: Math.min(40, Math.max(8, Math.round(tokens.spacing))),
      accentBar: tokens.decoration === "rule" ? "none" : tokens.decoration,
      divider: tokens.decoration === "rule" ? "accent" : "none",
      shadow: tokens.imageTreatment.shadow === "none" ? "none" : "soft",
      imageFrame: tokens.imageTreatment.borderWidth >= 6 ? "thick" : tokens.imageTreatment.borderWidth ? "thin" : "none",
    },
  }
}

/** The colours a user edits, in the order they are listed. */
export const PALETTE_FIELDS: Array<[keyof CustomThemeInput["colors"], string]> = [
  ["canvas", "Canvas arka planı"],
  ["surface", "Surface"],
  ["card", "Kart arka planı"],
  ["primaryText", "Ana metin"],
  ["secondaryText", "İkincil metin"],
  ["accent", "Vurgu 1"],
  ["accent2", "Vurgu 2"],
  ["accent3", "Vurgu 3"],
  ["border", "Kenarlık"],
  ["shadow", "Gölge"],
  ["highlight", "Vurgulama"],
  ["danger", "Danger"],
  ["success", "Success"],
  ["accentSoft", "Yumuşak vurgu"],
  ["warning", "Warning"],
]

/** A stored theme with every colour filled in from how it is drawn today. */
export function completeThemeInput(theme: CustomThemeInput): CustomThemeInput {
  const drawn = themeInputFrom(buildSlideTheme(theme), theme.name)
  return {
    name: theme.name,
    colors: { ...drawn.colors, ...theme.colors },
    typography: { ...theme.typography },
    style: { ...theme.style },
  }
}
