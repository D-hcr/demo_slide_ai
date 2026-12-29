import { beforeEach, describe, expect, it, vi } from "vitest"
import { AiError } from "../../server/ai/errors"

const authMock = vi.fn()
const runDeckChatCommandMock = vi.fn()
const selectMock = vi.fn()
const transactionMock = vi.fn()

vi.mock("@/lib/auth", () => ({ auth: authMock }))
vi.mock("@/lib/deckChat", () => ({ runDeckChatCommand: runDeckChatCommandMock }))
// No uploaded files: the chat route passes straight to the deck chat (see tests/knowledge).
vi.mock("@/server/knowledge/repository", () => ({ listFiles: async () => [], isMissingTable: () => false }))
vi.mock("drizzle-orm", () => ({
  and: vi.fn(() => "condition"),
  asc: vi.fn(() => "ascending"),
  desc: vi.fn(() => "descending"),
  eq: vi.fn(() => "equals"),
}))
vi.mock("@/db", () => ({
  schema: {
    documents: {
      id: "id",
      title: "title",
      content: "content",
      themeName: "themeName",
      artifactType: "artifactType",
      updatedAt: "updatedAt",
      version: "version",
      userId: "userId",
    },
    chatMessages: {
      id: "message-id",
      documentId: "documentId",
      role: "role",
      content: "message-content",
      createdAt: "createdAt",
    },
  },
  db: {
    select: selectMock,
    transaction: transactionMock,
  },
}))

const { POST } = await import("../../app/api/documents/[id]/chat/route")

const documentId = "123e4567-e89b-42d3-a456-426614174000"
const updatedDeck = {
  id: documentId,
  title: "Generated Presentation",
  themeName: "Default",
  slides: [{
    id: "server-slide-1",
    title: "Introduction",
    bullets: ["First point"],
    imagePrompt: "Abstract technology diagram",
    layout: "text-left",
  }],
}

type FailureStage = "user-insert" | "document-update" | "assistant-insert"
type CommittedState = { roles: string[]; version: number; documentUpdates: number }

let committed: CommittedState

function configureTransaction(options: {
  failAt?: FailureStage
  lockedVersion?: number
  conditionalUpdateConflict?: boolean
} = {}) {
  transactionMock.mockImplementation(async (callback) => {
    const pending: CommittedState = {
      roles: [...committed.roles],
      version: committed.version,
      documentUpdates: committed.documentUpdates,
    }
    const txSelect = vi.fn()
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({
            for: () => ({
              limit: async () => [{ id: documentId, version: options.lockedVersion ?? committed.version }],
            }),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({
            orderBy: async () => [
              { id: "message-1", role: "user", content: "Create a presentation", createdAt: new Date(1) },
              { id: "message-2", role: "assistant", content: "Presentation created.", createdAt: new Date(2) },
            ],
          }),
        }),
      })
    const tx = {
      select: txSelect,
      insert: vi.fn(() => ({
        values: vi.fn(async (value: { role: string }) => {
          if (value.role === "user" && options.failAt === "user-insert") throw new Error("db failure")
          if (value.role === "assistant" && options.failAt === "assistant-insert") throw new Error("db failure")
          pending.roles.push(value.role)
        }),
      })),
      update: vi.fn(() => ({
        set: () => ({
          where: () => ({
            returning: async () => {
              if (options.failAt === "document-update") throw new Error("db failure")
              if (options.conditionalUpdateConflict) return []
              pending.version += 1
              pending.documentUpdates += 1
              return [{ version: pending.version }]
            },
          }),
        }),
      })),
    }

    const result = await callback(tx)
    committed = pending
    return result
  })
}

function request() {
  return POST(
    new Request("http://localhost/api/documents/id/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Create a presentation" }),
    }),
    { params: Promise.resolve({ id: documentId }) }
  )
}

describe("chat AI persistence integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    committed = { roles: [], version: 1, documentUpdates: 0 }
    authMock.mockResolvedValue({ user: { id: "owner-1" } })
    runDeckChatCommandMock.mockResolvedValue({
      assistantText: "Presentation created.",
      updatedDeck,
    })
    selectMock
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({
            limit: async () => [{
              id: documentId,
              title: "New Presentation",
              content: [],
              themeName: "Default",
              updatedAt: new Date(0),
              version: 1,
            }],
          }),
        }),
      })
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({ orderBy: () => ({ limit: async () => [] }) }),
        }),
      })
    configureTransaction()
  })

  it("does not open a transaction or persist anything when the provider fails", async () => {
    runDeckChatCommandMock.mockRejectedValue(new AiError("AI_PROVIDER_UNAVAILABLE"))
    const response = await request()

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: "AI_PROVIDER_UNAVAILABLE",
        message: "The AI provider is temporarily unavailable.",
        requestId: expect.any(String),
      },
    })
    expect(transactionMock).not.toHaveBeenCalled()
    expect(committed).toEqual({ roles: [], version: 1, documentUpdates: 0 })
  })

  it("commits both messages and exactly one document version update together", async () => {
    const response = await request()

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      messages: [
        { role: "user", content: "Create a presentation" },
        { role: "assistant", content: "Presentation created." },
      ],
      deck: { title: "Generated Presentation", version: 2 },
    })
    expect(committed).toEqual({ roles: ["user", "assistant"], version: 2, documentUpdates: 1 })
    expect(runDeckChatCommandMock).toHaveBeenCalledTimes(1)
    expect(transactionMock).toHaveBeenCalledTimes(1)
  })

  it("rejects a duplicate in-flight AI job before a second provider call", async () => {
    const document = {
      id: documentId,
      title: "New Presentation",
      content: [],
      themeName: "Default",
      updatedAt: new Date(0),
      version: 1,
    }
    selectMock.mockReset()
    selectMock.mockImplementation(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [document],
          orderBy: () => ({ limit: async () => [] }),
        }),
      }),
    }))
    let release!: (value: { assistantText: string; updatedDeck: typeof updatedDeck }) => void
    runDeckChatCommandMock.mockImplementation(() => new Promise((resolve) => { release = resolve }))

    const first = request()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const duplicate = await request()
    expect(duplicate.status).toBe(409)
    await expect(duplicate.json()).resolves.toMatchObject({
      error: { code: "AI_JOB_IN_PROGRESS" },
    })
    expect(runDeckChatCommandMock).toHaveBeenCalledTimes(1)

    release({ assistantText: "Presentation created.", updatedDeck })
    await expect(first).resolves.toMatchObject({ status: 200 })
  })

  it("retries invalid AI output on the same document without duplicating the message pair", async () => {
    runDeckChatCommandMock.mockRejectedValueOnce(new AiError("AI_RESPONSE_INVALID", { retryable: true }))
    selectMock
      .mockReturnValueOnce({
        from: () => ({ where: () => ({ limit: async () => [{
          id: documentId, title: "New Presentation", content: [], themeName: "Default",
          updatedAt: new Date(0), version: 1,
        }] }) }),
      })
      .mockReturnValueOnce({
        from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => [] }) }) }),
      })

    const failed = await request()
    expect(failed.status).toBe(502)
    expect(transactionMock).not.toHaveBeenCalled()
    await expect(failed.json()).resolves.toMatchObject({
      error: { code: "AI_RESPONSE_INVALID", message: "AI response could not be validated. Please retry." },
    })
    const retry = await request()
    expect(retry.status).toBe(200)
    await expect(retry.json()).resolves.toMatchObject({ deck: { id: documentId, version: 2 } })
    expect(committed).toEqual({ roles: ["user", "assistant"], version: 2, documentUpdates: 1 })
    expect(transactionMock).toHaveBeenCalledOnce()
  })

  it.each([
    ["user message insert", "user-insert"],
    ["document update", "document-update"],
    ["assistant message insert", "assistant-insert"],
  ] as const)("rolls back every write when the %s fails", async (_name, failAt) => {
    configureTransaction({ failAt })
    const response = await request()

    expect(response.status).toBe(500)
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred.",
        requestId: expect.any(String),
      },
    })
    expect(committed).toEqual({ roles: [], version: 1, documentUpdates: 0 })
    expect(runDeckChatCommandMock).toHaveBeenCalledTimes(1)
  })

  it("returns a safe conflict and rolls back when the locked version changed during AI", async () => {
    configureTransaction({ lockedVersion: 2 })
    const response = await request()

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: "CONFLICT",
        message: "Document changed while the AI response was being generated. Please retry.",
        requestId: expect.any(String),
      },
    })
    expect(committed).toEqual({ roles: [], version: 1, documentUpdates: 0 })
    expect(runDeckChatCommandMock).toHaveBeenCalledTimes(1)
  })

  it("rolls back both messages if the conditional version update loses a race", async () => {
    configureTransaction({ conditionalUpdateConflict: true })
    const response = await request()

    expect(response.status).toBe(409)
    expect(committed).toEqual({ roles: [], version: 1, documentUpdates: 0 })
    expect(runDeckChatCommandMock).toHaveBeenCalledTimes(1)
  })
})
