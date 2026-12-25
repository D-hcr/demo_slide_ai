import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFile } from "node:fs/promises"
import { createDocumentClient } from "../../lib/api"

const authMock = vi.fn()
const insertValuesMock = vi.fn()

vi.mock("@/lib/auth", () => ({ auth: authMock }))
vi.mock("drizzle-orm", () => ({
  and: vi.fn(() => "owner-and-id"),
  desc: vi.fn(() => "updated-desc"),
  eq: vi.fn(() => "equals"),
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

  it("accepts the JSON create contract without returning 415", async () => {
    const response = await POST(request("{}"))
    expect(response.status).toBe(200)
    expect(insertValuesMock).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner-1" }))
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

describe("document create client", () => {
  it("sends application/json with a serialized payload", async () => {
    const fetcher = vi.fn(async () => Response.json({
      id: "doc-1",
      title: "New Presentation",
      themeName: "Default",
      updatedAt: new Date(0).toISOString(),
      version: 1,
    }))
    const client = createDocumentClient(fetcher)
    await client.create({ title: "Deck" })
    expect(fetcher).toHaveBeenCalledWith("/api/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Deck" }),
    })
  })

  it("coalesces double submit into one POST", async () => {
    let complete: ((response: Response) => void) | undefined
    const fetcher = vi.fn(() => new Promise<Response>((resolve) => { complete = resolve }))
    const client = createDocumentClient(fetcher)
    const first = client.create()
    const second = client.create()
    expect(fetcher).toHaveBeenCalledTimes(1)
    complete?.(Response.json({ id: "doc-1" }))
    await expect(Promise.all([first, second])).resolves.toEqual([{ id: "doc-1" }, { id: "doc-1" }])
  })

  it("allows retry after a failed request", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: { message: "Temporary failure" } }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ id: "doc-2" }))
    const client = createDocumentClient(fetcher)
    await expect(client.create()).rejects.toThrow("Temporary failure")
    await expect(client.create()).resolves.toMatchObject({ id: "doc-2" })
    expect(fetcher).toHaveBeenCalledTimes(2)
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
