import type {
  DeckMeta,
  Slide,
  SlideDeck,
  SlideLayout,
  SlidesArtifact,
  SlideTheme,
  PresentationElement,
  PresentationPlan,
} from "@/server/validation/schemas"

export type {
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
}

export type SlidesArtifactState = SlidesArtifact["state"]

export type DocumentContent =
  | {
      artifact: SlidesArtifact
    }
  | null
