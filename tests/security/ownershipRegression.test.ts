import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const protectedDocumentRoutes = [
  "app/api/documents/[id]/route.ts",
  "app/api/documents/[id]/chat/route.ts",
  "app/api/documents/[id]/duplicate/route.ts",
  "app/api/documents/[id]/export/pdf/route.ts",
  "app/api/documents/[id]/export/pptx/route.ts",
  "app/api/documents/[id]/meta/route.ts",
  "app/api/slides/regenerate/route.ts",
]

describe("document ownership regression", () => {
  it("keeps database sessions and propagates the authenticated user id", async () => {
    const source = await readFile(resolve(process.cwd(), "lib/auth.ts"), "utf8")
    expect(source).toContain('session: { strategy: "database" }')
    expect(source).toMatch(/session\.user[\s\S]*\.id\s*=\s*user\.id/)
  })

  it.each(protectedDocumentRoutes)("keeps auth and owner scoping in %s", async (route) => {
    const source = await readFile(resolve(process.cwd(), route), "utf8")
    expect(source).toContain("await auth()")
    expect(source).toContain("session.user.id")
    expect(source).toMatch(/eq\(schema\.documents\.userId,\s*session\.user\.id\)/)
  })

  it.each([
    "app/api/generate/route.ts",
    "app/api/slides/regenerate/route.ts",
    "app/api/image/generate/route.ts",
    "app/api/documents/route.ts",
    "app/api/documents/[id]/route.ts",
    "app/api/documents/[id]/chat/route.ts",
    "app/api/documents/[id]/meta/route.ts",
    "app/api/documents/[id]/duplicate/route.ts",
  ])("uses the central safe API error envelope in %s", async (route) => {
    const source = await readFile(resolve(process.cwd(), route), "utf8")
    expect(source).toContain("apiErrorResponse")
    expect(source).toContain("requestId")
  })
})
