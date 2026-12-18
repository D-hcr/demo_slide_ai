import type { SlideTheme } from "@/types/slide"

type ThemeInput = Pick<SlideTheme, "name" | "palette"> & {
  headingFont: string
  bodyFont: string
  gradient?: SlideTheme["gradient"]
  imageRadius?: number
  overlay?: SlideTheme["overlay"]
}

function theme(input: ThemeInput): Readonly<SlideTheme> {
  return Object.freeze({
    name: input.name,
    backgroundClass: "",
    textClass: "",
    accentClass: "",
    titleSize: "text-5xl",
    bulletSize: "text-2xl",
    fontFamily: "font-sans",
    headingFont: input.headingFont,
    bodyFont: input.bodyFont,
    minimumFontSize: 18,
    spacing: { safeMargin: 64, gap: 32 },
    palette: input.palette,
    gradient: input.gradient ?? {
      enabled: false,
      direction: "top-bottom",
      from: input.palette.background,
      to: input.palette.background,
    },
    overlay: input.overlay ?? { enabled: true, color: "#020617", opacity: 0.52 },
    imageStyle: { radius: input.imageRadius ?? 22, shadow: true, overlayOnImage: false },
    exportRules: { pdf: { forceExactColors: true }, pptx: { allowOverlay: true } },
  } satisfies SlideTheme)
}

export const modernTheme = theme({
  name: "Modern",
  headingFont: "Inter",
  bodyFont: "Inter",
  palette: { background: "#f8fafc", foreground: "#0f172a", accent: "#2563eb", muted: "#64748b" },
  gradient: { enabled: true, direction: "right-left", from: "#eff6ff", to: "#f8fafc" },
})

export const editorialTheme = theme({
  name: "Editorial",
  headingFont: "Georgia",
  bodyFont: "Arial",
  palette: { background: "#faf7f2", foreground: "#292524", accent: "#b45309", muted: "#78716c" },
  imageRadius: 6,
})

export const educationTheme = theme({
  name: "Education",
  headingFont: "Trebuchet MS",
  bodyFont: "Arial",
  palette: { background: "#f0fdfa", foreground: "#134e4a", accent: "#f97316", muted: "#0f766e" },
  gradient: { enabled: true, direction: "top-bottom", from: "#ecfeff", to: "#f0fdfa" },
  imageRadius: 28,
})

export const corporateTheme = theme({
  name: "Corporate",
  headingFont: "Arial",
  bodyFont: "Arial",
  palette: { background: "#ffffff", foreground: "#172554", accent: "#0369a1", muted: "#475569" },
  imageRadius: 12,
})

export const darkTheme = theme({
  name: "Dark",
  headingFont: "Inter",
  bodyFont: "Inter",
  palette: { background: "#09090b", foreground: "#fafafa", accent: "#38bdf8", muted: "#a1a1aa" },
  gradient: { enabled: true, direction: "left-right", from: "#020617", to: "#18181b" },
  overlay: { enabled: true, color: "#000000", opacity: 0.62 },
})

export const minimalTheme = theme({
  name: "Minimal",
  headingFont: "Helvetica Neue",
  bodyFont: "Helvetica Neue",
  palette: { background: "#ffffff", foreground: "#09090b", accent: "#18181b", muted: "#71717a" },
  imageRadius: 0,
  overlay: { enabled: true, color: "#000000", opacity: 0.44 },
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
