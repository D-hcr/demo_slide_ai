import type {
  DeckMeta,
  Slide,
  SlideDeck,
  SlideLayout,
  SlidesArtifact,
  SlideTheme,
  PresentationElement,
  PresentationPlan,
  CustomTheme,
  CustomThemeInput,
  ThemeFont,
  ImageSource,
} from "@/server/validation/schemas"

export type {
  ImageSource,
  CustomTheme,
  CustomThemeInput,
  ThemeFont,
  DeckMeta,
  Slide,
  SlideDeck,
  SlideLayout,
  SlidesArtifact,
  SlideTheme,
  PresentationElement,
  PresentationPlan,
}

export interface SlideDeckResponse {
  id?: string
  title?: string
  subtitle?: string
  language?: string
  audience?: string
  tone?: string
  aspectRatio?: "16:9"
  slides?: Slide[]
  content?: unknown
  themeName?: string
  customTheme?: CustomTheme
  meta?: DeckMeta
  pastLen?: number
  futureLen?: number
  version?: number
}

export type SlideContent = Pick<Slide, "title" | "bullets">
export type SlideImage = Pick<Slide, "imagePrompt" | "imageUrl">
export type SlideNotes = Slide["notes"]

export type ArtifactType = "slides"
export type ArtifactStatus = "ready" | "loading" | "error"

export type ArtifactMeta = {
  status?: ArtifactStatus
  error?: string | null
  lastAction?: "create" | "update" | "regenerate" | "manual-edit" | "export" | "undo" | "redo" | null
  lastCommandId?: string
  recentCommandIds?: string[]
}

export type SlidesArtifactState = SlidesArtifact["state"]

export type DocumentContent =
  | {
      artifact: SlidesArtifact
    }
  | null
