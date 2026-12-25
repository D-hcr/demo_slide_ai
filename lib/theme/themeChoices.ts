import { slideThemes } from "@/lib/slideThemes"
import { buildSlideTheme, resolveDeckTheme, deckThemeLabel } from "@/lib/theme/customTheme"
import type { CustomTheme, SlideDeck, SlideTheme } from "@/types/slide"

const CUSTOM = "custom:"

export const customThemeKey = (id: string) => `${CUSTOM}${id}`

export const customThemeIdFrom = (key: string) => key.startsWith(CUSTOM) ? key.slice(CUSTOM.length) : null

/** Built-in themes first, then the user's own. */
export function themeChoices(custom: CustomTheme[]): Array<{ key: string; label: string; theme: SlideTheme }> {
  return [
    ...slideThemes.map((theme) => ({ key: theme.name as string, label: theme.name as string, theme })),
    ...custom.map((entry) => ({ key: customThemeKey(entry.id), label: entry.name, theme: buildSlideTheme(entry) })),
  ]
}

export function deckThemeChoice(deck: Pick<SlideDeck, "themeName" | "customTheme">) {
  const theme = resolveDeckTheme(deck)
  return {
    key: deck.customTheme ? customThemeKey(deck.customTheme.id) : theme.name as string,
    label: deckThemeLabel(deck),
    theme,
  }
}

/** The theme fields a deck gets when a choice is picked. */
export function applyThemeChoice(deck: SlideDeck, key: string, custom: CustomTheme[]): SlideDeck {
  const id = customThemeIdFrom(key)
  if (id) {
    const picked = custom.find((entry) => entry.id === id)
    return picked ? { ...deck, customTheme: picked } : deck
  }
  const builtIn = slideThemes.find((theme) => theme.name === key)
  return builtIn ? { ...deck, themeName: builtIn.name, customTheme: undefined } : deck
}
