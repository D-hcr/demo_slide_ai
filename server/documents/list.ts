import { and, desc, eq, isNull, notInArray, or, sql } from "drizzle-orm"
import { db, schema } from "@/db"
import { getThemeByName } from "@/lib/slideThemes"
import { THEME_LIBRARY_TYPE } from "@/server/theme/library"
import { DRAFT_TYPE } from "./drafts"
import type { Presentation } from "@/components/sidebar/PresentationList"

/** The user's presentations; other rows kept in `documents` are not presentations. */
export function ownedPresentations(userId: string) {
  return and(
    eq(schema.documents.userId, userId),
    or(isNull(schema.documents.artifactType), notInArray(schema.documents.artifactType, [THEME_LIBRARY_TYPE, DRAFT_TYPE])),
  )
}

export async function listPresentations(userId: string, limit = 100): Promise<Presentation[]> {
  const rows = await db
    .select({
      id: schema.documents.id,
      title: schema.documents.title,
      themeName: schema.documents.themeName,
      updatedAt: schema.documents.updatedAt,
      customName: sql<string | null>`${schema.documents.content} #>> '{artifact,state,deck,customTheme,name}'`,
      customAccent: sql<string | null>`${schema.documents.content} #>> '{artifact,state,deck,customTheme,colors,accent}'`,
    })
    .from(schema.documents)
    .where(ownedPresentations(userId))
    .orderBy(desc(schema.documents.updatedAt))
    .limit(limit)

  return rows.map((row) => {
    const theme = getThemeByName(row.themeName ?? "Default")
    return {
      id: row.id,
      title: row.title ?? "Untitled",
      updatedAt: new Date(row.updatedAt).toISOString(),
      themeLabel: row.customName ?? theme.name,
      themeColor: /^#[0-9a-fA-F]{6}$/.test(row.customAccent ?? "") ? row.customAccent! : theme.tokens.accent,
    }
  })
}
