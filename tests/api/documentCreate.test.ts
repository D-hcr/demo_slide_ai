import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFile } from "node:fs/promises"

const authMock = vi.fn()
const insertValuesMock = vi.fn()

vi.mock("@/lib/auth", () => ({ auth: authMock }))
vi.mock("drizzle-orm", () => ({
  and: vi.fn(() => "owner-and-id"),
  desc: vi.fn(() => "updated-desc"),
  eq: vi.fn(() => "equals"),
  lt: vi.fn(() => "older"),
}))
vi.mock("@/db", () => ({
  schema: {
    documents: {
      id: "id",
      title: "title",
      themeName: "themeName",
      updatedAt: "updatedAt",
      version: "version",
      userId: "userId",
    },
  },
  db: {
    delete: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
    insert: vi.fn(() => ({ values: insertValuesMock })),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => []),
          orderBy: vi.fn(async () => []),
        })),
      })),
    })),
  },
}))

const { POST } = await import("../../app/api/documents/route")

function request(body: string, contentType = "application/json") {
  return new Request("http://localhost:3002/api/documents", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  })
}

describe("POST /api/documents", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authMock.mockResolvedValue({ user: { id: "owner-1" } })
    insertValuesMock.mockResolvedValue(undefined)
  })

  it("creates only a hidden draft for a request the user wrote", async () => {
    const response = await POST(request(JSON.stringify({ prompt: "  Güneş enerjisi sunumu  " })))
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ id: expect.any(String) })
    expect(insertValuesMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: "owner-1", artifactType: "draft", title: "Güneş enerjisi sunumu",
    }))
  })

  it.each([["{}"], ['{"prompt":"   "}'], ['{"title":"New Presentation"}']])("creates nothing for %s", async (body) => {
    expect((await POST(request(body))).status).toBe(400)
    expect(insertValuesMock).not.toHaveBeenCalled()
  })

  it("returns 415 for an unsupported media type", async () => {
    const response = await POST(request("{}", "text/plain"))
    expect(response.status).toBe(415)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "UNSUPPORTED_MEDIA_TYPE", message: expect.any(String), requestId: expect.any(String) },
    })
    expect(insertValuesMock).not.toHaveBeenCalled()
  })

  it("returns 400 for an invalid payload without exposing internals", async () => {
    const response = await POST(request(JSON.stringify({ ownerId: "attacker" })))
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR", message: "Invalid request.", requestId: expect.any(String) },
    })
    expect(insertValuesMock).not.toHaveBeenCalled()
  })

  it("returns 401 before parsing or writing for an unauthenticated request", async () => {
    authMock.mockResolvedValue(null)
    const response = await POST(request("{}"))
    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "AUTHENTICATION_REQUIRED", requestId: expect.any(String) },
    })
    expect(insertValuesMock).not.toHaveBeenCalled()
  })
})

describe("creation controls", () => {
  it("has no call that makes an empty presentation", async () => {
    const route = await readFile("app/api/documents/route.ts", "utf8")
    expect(route).not.toContain("New Presentation")
  })

  it("keeps create controls disabled and accessible while pending", async () => {
    const chatInput = await readFile("components/chat/ChatInput.tsx", "utf8")
    const presentationList = await readFile("components/sidebar/PresentationList.tsx", "utf8")
    expect(chatInput).toContain("pendingRef.current")
    expect(chatInput).toContain("disabled={disabled || pending}")
    expect(chatInput).toContain("aria-busy={pending}")
    expect(presentationList).toContain("disabled={newPending}")
    expect(presentationList).toContain("aria-busy={newPending}")
  })
})
