import { beforeEach, describe, expect, it, vi } from "vitest"
import { buildSlidesArtifactEnvelope } from "../../lib/artifacts/slidesArtifact"
import { buildDocumentUpdatePayload, canonicalizeDeck } from "../../lib/presentation/canonical"
import { DEFAULT_CUSTOM_THEME } from "../../lib/theme/customTheme"

const authMock = vi.fn()
const selectMock = vi.fn()
const updateMock = vi.fn()
const returningMock = vi.fn()
const eqMock = vi.fn(() => "equals")

vi.mock("@/lib/auth", () => ({ auth: authMock }))
vi.mock("drizzle-orm", () => ({
  and: vi.fn(() => "owner-id-version"),
  eq: eqMock,
}))
vi.mock("@/db", () => ({
  schema: {
    documents: {
      id: "id", title: "title", content: "content", themeName: "themeName",
      artifactType: "artifactType", updatedAt: "updatedAt", version: "version", userId: "userId",
    },
  },
  db: { select: selectMock, update: updateMock },
}))

const { PATCH } = await import("../../app/api/documents/[id]/route")

const documentId = "123e4567-e89b-42d3-a456-426614174000"
const currentDeck = canonicalizeDeck({
  id: documentId,
  title: "Güneş Sistemi",
  themeName: "Education",
  slides: [{
    id: "server-slide-1",
    title: "Gezegenlere Yolculuk",
    bullets: ["Sekiz gezegen Güneş'in çevresinde dolanır."],
    imagePrompt: "Solar System classroom illustration, wide composition, no text",
    layout: "text-image",
  }],
})

function storedDocument(version = 4) {
  const state = { deck: currentDeck, past: [], future: [] }
  return {
    id: documentId,
    title: currentDeck.title,
    themeName: currentDeck.themeName,
    content: buildSlidesArtifactEnvelope({
      docId: documentId,
      title: currentDeck.title,
      themeName: currentDeck.themeName,
      state,
      bumpVersion: false,
      lastAction: "create",
    }),
    version,
    updatedAt: new Date(0),
  }
}

function request(body: unknown, contentType = "application/json") {
  return PATCH(new Request(`http://localhost/api/documents/${documentId}`, {
    method: "PATCH",
    headers: { "content-type": contentType },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: documentId }) })
}

describe("PATCH /api/documents/[id] canonical persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authMock.mockResolvedValue({ user: { id: "owner-1" } })
    selectMock.mockReturnValue({
      from: () => ({ where: () => ({ limit: async () => [storedDocument()] }) }),
    })
    returningMock.mockResolvedValue([{ id: documentId }])
    updateMock.mockReturnValue({
      set: () => ({ where: () => ({ returning: returningMock }) }),
    })
  })

  it("stores a chosen user theme with the deck and removes it on null", async () => {
    const custom = { ...DEFAULT_CUSTOM_THEME, id: "123e4567-e89b-42d3-a456-426614174009" }
    const chosen = await request(buildDocumentUpdatePayload({ ...currentDeck, customTheme: custom }, 4))
    expect(chosen.status).toBe(200)
    expect((await chosen.json()).customTheme).toEqual(custom)
    const removed = await request(buildDocumentUpdatePayload(currentDeck, 4))
    expect(await removed.json()).not.toHaveProperty("customTheme")
  })

  it("accepts a normal editor payload, persists element edits, and increments version once", async () => {
    const edited = structuredClone(currentDeck)
    edited.slides[0].title = "Gezegenlerin Büyük Ailesi"
    edited.slides[0].bullets = ["Dört kayalık gezegen", "Dört dev gezegen"]
    edited.slides[0].elements![0] = { ...edited.slides[0].elements![0], x: 0.12, width: 0.7 }
    edited.slides[0].elements!.push({
      id: "client-new-text", type: "text", x: 0.1, y: 0.8, width: 0.4, height: 0.08,
      rotation: 0, zIndex: 7, opacity: 1, hidden: false, text: "Yeni açıklama",
    })

    const response = await request(buildDocumentUpdatePayload(edited, 4))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({ version: 5, title: "Güneş Sistemi" })
    expect(body.slides[0]).toMatchObject({ title: "Gezegenlerin Büyük Ailesi" })
    expect(body.slides[0].elements).toEqual(expect.arrayContaining([
      expect.objectContaining({ x: 0.12, width: 0.7 }),
      expect.objectContaining({ text: "Yeni açıklama" }),
    ]))
    expect(body.slides[0].elements.some((element: { id: string }) => element.id === "client-new-text")).toBe(false)
    expect(returningMock).toHaveBeenCalledOnce()
    expect(eqMock).toHaveBeenCalledWith("userId", "owner-1")
  })

  it("returns 409 without writing for a stale version", async () => {
    const response = await request(buildDocumentUpdatePayload(currentDeck, 3))
    expect(response.status).toBe(409)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("returns 409 when the conditional update loses a race", async () => {
    returningMock.mockResolvedValue([])
    const response = await request(buildDocumentUpdatePayload(currentDeck, 4))
    expect(response.status).toBe(409)
  })

  it("returns 422 for an invalid editor payload and 415 for the wrong media type", async () => {
    const invalid = await request({ ...buildDocumentUpdatePayload(currentDeck, 4), aspectRatio: "4:3" })
    expect(invalid.status).toBe(422)
    const unsupported = await request(buildDocumentUpdatePayload(currentDeck, 4), "text/plain")
    expect(unsupported.status).toBe(415)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("returns 401 before document access", async () => {
    authMock.mockResolvedValue(null)
    const response = await request(buildDocumentUpdatePayload(currentDeck, 4))
    expect(response.status).toBe(401)
    expect(selectMock).not.toHaveBeenCalled()
  })
})
