import { and, eq } from "drizzle-orm"
import { db, schema } from "@/db"
import { ApiError } from "@/server/api/errors"
import { customThemeSchema } from "@/server/validation/schemas"
import { LIMITS } from "@/server/validation/limits"
import type { CustomTheme, CustomThemeInput } from "@/types/slide"

/**
 * A user's own slide themes. The users table has no JSON column, so the library
 * is one owner-scoped row in `documents` (no migration). Its ID is not a UUID,
 * so every /api/documents/[id] route refuses it, and lists filter it by type.
 */
export const THEME_LIBRARY_TYPE = "theme-library"

const libraryId = (userId: string) => `${THEME_LIBRARY_TYPE}:${userId}`

const owned = (userId: string) => [
  eq(schema.documents.id, libraryId(userId)),
  eq(schema.documents.userId, userId),
  eq(schema.documents.artifactType, THEME_LIBRARY_TYPE),
] as const

export async function loadThemeLibrary(userId: string): Promise<{ themes: CustomTheme[]; version: number }> {
  const rows = await db
    .select({ content: schema.documents.content, version: schema.documents.version })
    .from(schema.documents)
    .where(and(...owned(userId)))
    .limit(1)
  const stored = (rows[0]?.content as { themes?: unknown } | undefined)?.themes
  const themes = (Array.isArray(stored) ? stored : []).flatMap((entry) => {
    const parsed = customThemeSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
  return { themes, version: rows[0]?.version ?? 0 }
}

const conflict = () => new ApiError("CONFLICT", 409, "Temalar başka bir yerde değişti. Sayfayı yenileyip tekrar deneyin.")

async function changeThemeLibrary(userId: string, change: (themes: CustomTheme[]) => CustomTheme[]) {
  const current = await loadThemeLibrary(userId)
  const themes = change(current.themes)
  const now = new Date()
  const written = current.version
    ? await db.update(schema.documents)
      .set({ content: { themes }, version: current.version + 1, updatedAt: now })
      .where(and(...owned(userId), eq(schema.documents.version, current.version)))
      .returning()
    : await db.insert(schema.documents).values({
      id: libraryId(userId),
      userId,
      title: "Tema kitaplığı",
      artifactType: THEME_LIBRARY_TYPE,
      version: 1,
      content: { themes },
      createdAt: now,
      updatedAt: now,
    }).onConflictDoNothing().returning()
  if (written.length !== 1) throw conflict()
  return themes
}

const notFound = () => new ApiError("NOT_FOUND", 404, "Tema bulunamadı.")

function assertFreeName(themes: CustomTheme[], name: string, ownId?: string) {
  const key = name.toLocaleLowerCase("tr-TR")
  if (themes.some((theme) => theme.id !== ownId && theme.name.toLocaleLowerCase("tr-TR") === key)) {
    throw new ApiError("VALIDATION_ERROR", 400, "Bu adda bir temanız zaten var.")
  }
}

export async function createTheme(userId: string, input: CustomThemeInput) {
  const theme = { ...input, id: crypto.randomUUID() }
  const themes = await changeThemeLibrary(userId, (current) => {
    if (current.length >= LIMITS.customThemeCount) {
      throw new ApiError("VALIDATION_ERROR", 400, `En fazla ${LIMITS.customThemeCount} tema kaydedebilirsiniz.`)
    }
    assertFreeName(current, theme.name)
    return [...current, theme]
  })
  return { theme, themes }
}

export async function updateTheme(userId: string, id: string, input: CustomThemeInput) {
  const theme = { ...input, id }
  const themes = await changeThemeLibrary(userId, (current) => {
    if (!current.some((entry) => entry.id === id)) throw notFound()
    assertFreeName(current, theme.name, id)
    return current.map((entry) => entry.id === id ? theme : entry)
  })
  return { theme, themes }
}

export async function deleteTheme(userId: string, id: string) {
  // Decks carry their own copy, so deleting a theme never changes a presentation.
  const themes = await changeThemeLibrary(userId, (current) => {
    if (!current.some((entry) => entry.id === id)) throw notFound()
    return current.filter((entry) => entry.id !== id)
  })
  return { themes }
}
