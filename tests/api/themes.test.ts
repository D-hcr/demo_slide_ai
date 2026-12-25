import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CUSTOM_THEME } from "../../lib/theme/customTheme"

type Row = Record<string, unknown>
let rows: Row[] = []
const authMock = vi.fn()

type Condition = [string, unknown]
const matches = (row: Row, conditions: Condition[]) => conditions.every(([column, value]) => row[column] === value)

vi.mock("@/lib/auth", () => ({ auth: authMock }))
vi.mock("drizzle-orm", () => ({
  eq: (column: string, value: unknown) => [column, value],
  and: (...conditions: Condition[]) => conditions,
}))
vi.mock("@/db", () => ({
  schema: {
    documents: { id: "id", userId: "userId", artifactType: "artifactType", content: "content", version: "version" },
  },
  db: {
    select: () => ({ from: () => ({ where: (where: Condition[]) => ({ limit: async () => structuredClone(rows.filter((row) => matches(row, where))) }) }) }),
    insert: () => ({ values: (value: Row) => ({ onConflictDoNothing: () => ({ returning: async () => {
      if (rows.some((row) => row.id === value.id)) return []
      rows.push(value)
      return [value]
    } }) }) }),
    update: () => ({ set: (patch: Row) => ({ where: (where: Condition[]) => ({ returning: async () => {
      const found = rows.filter((row) => matches(row, where))
      found.forEach((row) => Object.assign(row, patch))
      return found
    } }) }) }),
  },
}))

const { GET, POST } = await import("../../app/api/themes/route")
const { PUT, DELETE } = await import("../../app/api/themes/[id]/route")

const send = (method: string, body?: unknown) => new Request("http://localhost/api/themes", {
  method,
  headers: body === undefined ? {} : { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
})
const context = (id: string) => ({ params: Promise.resolve({ id }) })
const themes = async () => (await (await GET()).json()).themes as Array<{ id: string; name: string }>

describe("/api/themes", () => {
  beforeEach(() => {
    rows = []
    authMock.mockResolvedValue({ user: { id: "owner-1" } })
  })

  it("creates, updates and deletes themes in one owner-scoped row", async () => {
    const created = await POST(send("POST", { theme: DEFAULT_CUSTOM_THEME }))
    expect(created.status).toBe(201)
    const { theme } = await created.json()
    expect(rows).toEqual([expect.objectContaining({ id: "theme-library:owner-1", userId: "owner-1", artifactType: "theme-library" })])

    const updated = await PUT(send("PUT", { theme: { ...DEFAULT_CUSTOM_THEME, name: "Yeni ad" } }), context(theme.id))
    expect(updated.status).toBe(200)
    expect(await themes()).toEqual([expect.objectContaining({ id: theme.id, name: "Yeni ad" })])
    expect(rows[0].version).toBe(2)

    expect((await DELETE(send("DELETE"), context(theme.id))).status).toBe(200)
    expect(await themes()).toEqual([])
  })

  it("never shows or changes another user's themes", async () => {
    const { theme } = await (await POST(send("POST", { theme: DEFAULT_CUSTOM_THEME }))).json()
    authMock.mockResolvedValue({ user: { id: "intruder" } })
    expect(await themes()).toEqual([])
    expect((await DELETE(send("DELETE"), context(theme.id))).status).toBe(404)
    authMock.mockResolvedValue({ user: { id: "owner-1" } })
    expect(await themes()).toHaveLength(1)
  })

  it("requires sign-in and rejects invalid input and duplicate names", async () => {
    authMock.mockResolvedValue(null)
    expect((await GET()).status).toBe(401)
    expect((await POST(send("POST", { theme: DEFAULT_CUSTOM_THEME }))).status).toBe(401)
    authMock.mockResolvedValue({ user: { id: "owner-1" } })
    const invalid = { ...DEFAULT_CUSTOM_THEME, colors: { ...DEFAULT_CUSTOM_THEME.colors, accent: "javascript:1" } }
    expect((await POST(send("POST", { theme: invalid }))).status).toBe(422)
    await POST(send("POST", { theme: DEFAULT_CUSTOM_THEME }))
    expect((await POST(send("POST", { theme: DEFAULT_CUSTOM_THEME }))).status).toBe(400)
    expect((await PUT(send("PUT", { theme: DEFAULT_CUSTOM_THEME }), context("not-an-id"))).status).toBe(400)
  })
})
