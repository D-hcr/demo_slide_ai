// /lib/api.ts
import { readApiError } from "@/lib/api/clientError"

export type CreateDocumentPayload = {
  title?: string
  themeName?: "Default" | "Dark" | "Sunset" | "Forest" | "Royal" | "Minimal"
}

export type CreatedDocument = {
  id: string
  title: string
  themeName: string
  updatedAt: string
  version: number
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export function createDocumentClient(fetcher: Fetcher = fetch) {
  let inFlight: Promise<CreatedDocument> | null = null

  function create(payload: CreateDocumentPayload = {}) {
    if (inFlight) return inFlight

    const operation = (async () => {
      const res = await fetcher("/api/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error(await readApiError(res, "Failed to create document"))

      const value = await res.json() as unknown
      if (typeof value !== "object" || value === null || !("id" in value) || typeof value.id !== "string") {
        throw new Error("Invalid create document response")
      }
      return value as CreatedDocument
    })()

    inFlight = operation
    void operation.then(
      () => { if (inFlight === operation) inFlight = null },
      () => { if (inFlight === operation) inFlight = null }
    )
    return operation
  }

  return { create, isPending: () => inFlight !== null }
}

const defaultDocumentClient = createDocumentClient()

export async function createDocument() {
  return defaultDocumentClient.create({})
}
