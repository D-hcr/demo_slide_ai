/**
 * Embedding providers. Without configuration retrieval uses PostgreSQL full-text
 * search; a half-filled or unknown configuration is an error, never ignored.
 */
export class ProviderConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ProviderConfigError"
  }
}

export type EmbeddingProvider = {
  model: string
  embed(texts: string[]): Promise<number[][]>
}

type Env = Record<string, string | undefined>

/** Shared by the embedding and vision settings, which have the same shape. */
export function openAiCompatibleConfig(env: Env, prefix: "EMBEDDING" | "VISION") {
  const provider = env[`${prefix}_PROVIDER`]?.trim().toLowerCase()
  if (!provider || provider === "none") return null
  if (provider !== "openai" && provider !== "openai-compatible") {
    throw new ProviderConfigError(`${prefix}_PROVIDER değeri tanınmıyor (openai veya openai-compatible olabilir).`)
  }
  const apiKey = env[`${prefix}_API_KEY`]?.trim()
  const model = env[`${prefix}_MODEL`]?.trim()
  const baseUrl = (env[`${prefix}_BASE_URL`]?.trim() || (provider === "openai" ? "https://api.openai.com/v1" : "")).replace(/\/+$/, "")
  const missing = [!apiKey && `${prefix}_API_KEY`, !model && `${prefix}_MODEL`, !baseUrl && `${prefix}_BASE_URL`].filter(Boolean)
  if (missing.length) throw new ProviderConfigError(`Eksik yapılandırma: ${missing.join(", ")}.`)
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    throw new ProviderConfigError(`${prefix}_BASE_URL geçerli bir adres değil.`)
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new ProviderConfigError(`${prefix}_BASE_URL HTTPS olmalı.`)
  }
  return { apiKey: apiKey!, model: model!, baseUrl }
}

export function createEmbeddingProvider(env: Env = process.env, fetcher: typeof fetch = fetch): EmbeddingProvider | null {
  const config = openAiCompatibleConfig(env, "EMBEDDING")
  if (!config) return null
  const dimensions = Number(env.EMBEDDING_DIMENSIONS)
  return {
    model: config.model,
    async embed(texts) {
      const vectors: number[][] = []
      for (let start = 0; start < texts.length; start += 64) {
        const input = texts.slice(start, start + 64)
        const response = await fetcher(`${config.baseUrl}/embeddings`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
          body: JSON.stringify({ model: config.model, input, ...(Number.isInteger(dimensions) && dimensions > 0 ? { dimensions } : {}) }),
          signal: AbortSignal.timeout(30_000),
        })
        // The body is not logged or forwarded: it can echo the text that was sent.
        if (!response.ok) throw new Error(`Embedding request failed with status ${response.status}`)
        const data = (await response.json() as { data?: Array<{ index: number; embedding: number[] }> }).data
        const ordered = [...(data ?? [])].sort((left, right) => left.index - right.index).map((item) => item.embedding)
        if (ordered.length !== input.length || ordered.some((vector) => !Array.isArray(vector) || !vector.every(Number.isFinite))) {
          throw new Error("Embedding response is invalid")
        }
        vectors.push(...ordered)
      }
      return vectors
    },
  }
}
