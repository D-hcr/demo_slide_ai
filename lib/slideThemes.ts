import type { SlideTheme } from "@/types/slide"

type Tokens = SlideTheme["tokens"]

type ThemeInput = {
  name: SlideTheme["name"]
  /** Single font family name used by PowerPoint for headings / body. */
  exportFonts: { heading: string; body: string }
  gradient?: SlideTheme["gradient"]
  overlay: { color: string; opacity: number }
  tokens: Tokens
}

function theme(input: ThemeInput): Readonly<SlideTheme> {
  const { tokens } = input
  return Object.freeze({
    name: input.name,
    backgroundClass: "",
    textClass: "",
    accentClass: "",
    titleSize: "text-5xl",
    bulletSize: "text-2xl",
    fontFamily: "font-sans",
    headingFont: input.exportFonts.heading,
    bodyFont: input.exportFonts.body,
    minimumFontSize: 18,
    spacing: { safeMargin: 48, gap: tokens.spacing },
    palette: {
      background: tokens.canvasBackground,
      foreground: tokens.primaryText,
      accent: tokens.accent,
      muted: tokens.mutedText,
    },
    gradient: input.gradient ?? {
      enabled: false,
      direction: "top-bottom",
      from: tokens.canvasBackground,
      to: tokens.canvasBackground,
    },
    overlay: { enabled: true, ...input.overlay },
    imageStyle: { radius: tokens.imageTreatment.radius, shadow: tokens.imageTreatment.shadow !== "none", overlayOnImage: false },
    exportRules: { pdf: { forceExactColors: true }, pptx: { allowOverlay: true } },
    tokens,
  } satisfies SlideTheme)
}

const SANS = "Inter, 'Segoe UI', Roboto, 'Noto Sans', 'Liberation Sans', Arial, sans-serif"

export const modernTheme = theme({
  name: "Modern",
  exportFonts: { heading: "Segoe UI", body: "Segoe UI" },
  gradient: { enabled: true, direction: "right-left", from: "#eef3ff", to: "#fbfaf4" },
  overlay: { color: "#0b1f4b", opacity: 0.78 },
  tokens: {
    canvasBackground: "#fbfaf4",
    surface: "#e8f0ff",
    surfaceElevated: "#ffffff",
    primaryText: "#0b1f4b",
    secondaryText: "#243456",
    mutedText: "#55617d",
    accent: "#2563eb",
    accentSecondary: "#93c5fd",
    accentSoft: "#dbe6ff",
    border: "#c7d7fe",
    shadow: "0 14px 34px rgba(37,99,235,0.16)",
    headingFont: SANS,
    bodyFont: SANS,
    headingScale: 1,
    bodyScale: 1,
    headingWeight: 800,
    lineHeight: 1.32,
    radius: 20,
    spacing: 20,
    card: { borderWidth: 0, borderEdge: "all" },
    decoration: "bar",
    imageTreatment: { radius: 22, borderWidth: 0, borderColor: "#c7d7fe", shadow: "0 18px 40px rgba(11,31,75,0.22)" },
  },
})

const SERIF = "Georgia, 'Noto Serif', 'Liberation Serif', 'Times New Roman', serif"

export const editorialTheme = theme({
  name: "Editorial",
  exportFonts: { heading: "Georgia", body: "Arial" },
  overlay: { color: "#2b211c", opacity: 0.72 },
  tokens: {
    canvasBackground: "#faf6ee",
    surface: "#fffdf8",
    surfaceElevated: "#ffffff",
    primaryText: "#26221f",
    secondaryText: "#453d37",
    mutedText: "#6b6059",
    accent: "#b4481f",
    accentSecondary: "#e59866",
    accentSoft: "#f2e2d4",
    border: "#c9b8a6",
    shadow: "none",
    headingFont: SERIF,
    bodyFont: "Arial, 'Liberation Sans', Helvetica, sans-serif",
    headingScale: 1.06,
    bodyScale: 0.96,
    headingWeight: 700,
    lineHeight: 1.42,
    radius: 0,
    spacing: 26,
    card: { borderWidth: 3, borderEdge: "top" },
    decoration: "rule",
    imageTreatment: { radius: 0, borderWidth: 10, borderColor: "#ffffff", shadow: "0 2px 14px rgba(60,40,20,0.20)" },
  },
})

const ROUNDED = "'Trebuchet MS', Ubuntu, 'DejaVu Sans', Verdana, sans-serif"

export const educationTheme = theme({
  name: "Education",
  exportFonts: { heading: "Trebuchet MS", body: "Verdana" },
  gradient: { enabled: true, direction: "top-bottom", from: "#fff8e6", to: "#e7f8ee" },
  overlay: { color: "#0f3d2e", opacity: 0.8 },
  tokens: {
    canvasBackground: "#fff8e6",
    surface: "#ffffff",
    surfaceElevated: "#ffffff",
    primaryText: "#0f3d2e",
    secondaryText: "#174c3a",
    mutedText: "#3d6656",
    accent: "#e8740c",
    accentSecondary: "#ffc93c",
    accentSoft: "#ffefbd",
    border: "#f4b922",
    shadow: "0 6px 0 rgba(15,61,46,0.12)",
    headingFont: ROUNDED,
    bodyFont: "Ubuntu, 'DejaVu Sans', Verdana, sans-serif",
    headingScale: 1,
    bodyScale: 1,
    headingWeight: 700,
    lineHeight: 1.36,
    radius: 30,
    spacing: 22,
    card: { borderWidth: 4, borderEdge: "all" },
    decoration: "dots",
    imageTreatment: { radius: 36, borderWidth: 8, borderColor: "#ffc93c", shadow: "none" },
  },
})

const OFFICE = "Calibri, Carlito, 'Liberation Sans Narrow', 'Liberation Sans', Arial, sans-serif"

export const corporateTheme = theme({
  name: "Corporate",
  exportFonts: { heading: "Calibri", body: "Calibri" },
  overlay: { color: "#102a43", opacity: 0.82 },
  tokens: {
    canvasBackground: "#ffffff",
    surface: "#f1f5f9",
    surfaceElevated: "#ffffff",
    primaryText: "#102a43",
    secondaryText: "#243b53",
    mutedText: "#52667a",
    accent: "#1f4e79",
    accentSecondary: "#7a98b5",
    accentSoft: "#e3ebf3",
    border: "#cbd5e1",
    shadow: "none",
    headingFont: OFFICE,
    bodyFont: OFFICE,
    headingScale: 0.95,
    bodyScale: 1,
    headingWeight: 700,
    lineHeight: 1.28,
    radius: 4,
    spacing: 18,
    card: { borderWidth: 1, borderEdge: "all" },
    decoration: "band",
    imageTreatment: { radius: 4, borderWidth: 1, borderColor: "#cbd5e1", shadow: "none" },
  },
})

const TECH = "'Ubuntu Sans', 'Segoe UI', Inter, 'Noto Sans', sans-serif"

export const darkTheme = theme({
  name: "Dark",
  exportFonts: { heading: "Segoe UI", body: "Segoe UI" },
  gradient: { enabled: true, direction: "left-right", from: "#0b1120", to: "#161f38" },
  overlay: { color: "#05070f", opacity: 0.7 },
  tokens: {
    canvasBackground: "#0f172a",
    surface: "#1e293b",
    surfaceElevated: "#273449",
    primaryText: "#f8fafc",
    secondaryText: "#dbe4f0",
    mutedText: "#a8b6ca",
    accent: "#a78bfa",
    accentSecondary: "#22d3ee",
    accentSoft: "#2e2a52",
    border: "#3b4a66",
    shadow: "0 0 28px rgba(167,139,250,0.22)",
    headingFont: TECH,
    bodyFont: TECH,
    headingScale: 1,
    bodyScale: 1,
    headingWeight: 750,
    lineHeight: 1.36,
    radius: 16,
    spacing: 20,
    card: { borderWidth: 1, borderEdge: "all" },
    decoration: "duo",
    imageTreatment: { radius: 16, borderWidth: 2, borderColor: "#22d3ee", shadow: "0 0 34px rgba(34,211,238,0.28)" },
  },
})

const GROTESK = "'Helvetica Neue', Helvetica, 'Nimbus Sans', 'Liberation Sans', Arial, sans-serif"

export const minimalTheme = theme({
  name: "Minimal",
  exportFonts: { heading: "Helvetica", body: "Helvetica" },
  overlay: { color: "#000000", opacity: 0.66 },
  tokens: {
    canvasBackground: "#ffffff",
    surface: "#ffffff",
    surfaceElevated: "#ffffff",
    primaryText: "#0a0a0a",
    secondaryText: "#262626",
    mutedText: "#666666",
    accent: "#d7263d",
    accentSecondary: "#d7263d",
    accentSoft: "#f4f4f4",
    border: "#0a0a0a",
    shadow: "none",
    headingFont: GROTESK,
    bodyFont: GROTESK,
    headingScale: 0.92,
    bodyScale: 0.92,
    headingWeight: 500,
    lineHeight: 1.45,
    radius: 0,
    spacing: 34,
    card: { borderWidth: 1, borderEdge: "top" },
    decoration: "square",
    imageTreatment: { radius: 0, borderWidth: 0, borderColor: "#0a0a0a", shadow: "none" },
  },
})

export const defaultTheme = modernTheme

export const slideThemes = Object.freeze([
  modernTheme,
  editorialTheme,
  educationTheme,
  corporateTheme,
  darkTheme,
  minimalTheme,
] as const)

const legacyThemeAliases: Record<string, SlideTheme["name"]> = {
  default: "Modern",
  sunset: "Editorial",
  forest: "Education",
  royal: "Corporate",
}

export function getThemeByName(name?: string): SlideTheme {
  const query = (name ?? "").trim().toLowerCase()
  const resolved = legacyThemeAliases[query]?.toLowerCase() ?? query
  return slideThemes.find((item) => item.name.toLowerCase() === resolved) ?? defaultTheme
}

export function resolveThemeName(name?: string): string {
  return getThemeByName(name).name
}

export function pickThemeForTopic(topic?: string): SlideTheme {
  const value = (topic ?? "").toLocaleLowerCase("tr-TR")
  if (/(okul|eğitim|öğrenci|bilim|uzay|güneş sistemi)/.test(value)) return educationTheme
  if (/(finans|bank|yatırım|kurumsal|strateji)/.test(value)) return corporateTheme
  if (/(hikâye|kültür|sanat|tarih|yayın)/.test(value)) return editorialTheme
  if (/(teknoloji|yapay zeka|siber|veri|cloud)/.test(value)) return darkTheme
  return modernTheme
}
