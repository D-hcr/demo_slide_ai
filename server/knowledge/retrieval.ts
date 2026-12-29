/** Ranks chunks for a question: semantic when vectors exist, full-text otherwise. */
import { KNOWLEDGE_LIMITS } from "./limits"
import { createEmbeddingProvider, type EmbeddingProvider } from "./embeddings"
import * as repository from "./repository"
import type { StoredChunk } from "./repository"
import { queryTerms } from "./search"
import { logKnowledge } from "./log"

export type RetrievedChunk = StoredChunk & { score: number }

export const MINIMUM_LEXICAL_COVERAGE = 0.34
export const MINIMUM_SEMANTIC_SCORE = 0.3

function cosine(left: number[], right: number[]) {
  if (left.length !== right.length) return 0
  let dot = 0
  let a = 0
  let b = 0
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index]
    a += left[index] ** 2
    b += right[index] ** 2
  }
  return a && b ? dot / Math.sqrt(a * b) : 0
}

/**
 * How many of the question's words a chunk has. `coverage` decides whether it is
 * relevant at all; `score` also favours words that are rare in these files, and
 * only orders the results (a word found nowhere must not hide the ones found).
 */
function lexicalScores(candidates: StoredChunk[], terms: string[], total: number) {
  const words = candidates.map((chunk) => chunk.searchText.split(" "))
  const hits = words.map((list) => terms.map((term) => list.reduce((count, word) => count + Number(word.startsWith(term)), 0)))
  const weights = terms.map((_, term) => {
    const found = hits.reduce((count, row) => count + Number(row[term] > 0), 0)
    return found ? Math.log(1 + (Math.max(total, found) - found + 0.5) / (found + 0.5)) : 0
  })
  const sum = weights.reduce((value, weight) => value + weight, 0) || 1
  return hits.map((row) => {
    const matched = row.filter(Boolean).length
    const coverage = terms.length ? matched / terms.length : 0
    const weighted = row.reduce((value, count, term) =>
      value + weights[term] * (count ? 0.85 + 0.15 * (count / (count + 1)) : 0), 0) / sum
    return { matched, coverage, score: (coverage + weighted) / 2 }
  })
}

const overlap = (left: string, right: string) => {
  const a = new Set(left.split(" "))
  const b = new Set(right.split(" "))
  let shared = 0
  for (const word of a) shared += Number(b.has(word))
  return shared / Math.min(a.size, b.size)
}

/** Keeps the best chunks, drops near-repeats and leaves room for other files. */
export function selectChunks(ranked: RetrievedChunk[], limit: number = KNOWLEDGE_LIMITS.retrievedChunks) {
  const files = new Set(ranked.map((chunk) => chunk.fileId)).size
  const perFile = files > 1 ? Math.max(2, Math.ceil(limit * 2 / 3)) : limit
  const selected: RetrievedChunk[] = []
  for (const chunk of ranked) {
    if (selected.length >= limit) break
    if (selected.filter((item) => item.fileId === chunk.fileId).length >= perFile) continue
    if (selected.some((item) => overlap(item.searchText, chunk.searchText) > 0.85)) continue
    selected.push(chunk)
  }
  return selected
}

export function rankChunks(
  candidates: StoredChunk[],
  terms: string[],
  options: { total?: number; vector?: number[]; model?: string } = {},
): RetrievedChunk[] {
  const lexical = lexicalScores(candidates, terms, options.total ?? candidates.length)
  return candidates
    .map((chunk, index) => {
      const comparable = options.vector && chunk.embedding && chunk.embeddingModel === options.model
      const semantic = comparable ? cosine(options.vector!, chunk.embedding!) : null
      const { matched, coverage, score: words } = lexical[index]
      const relevant = semantic === null
        ? matched >= 2 || coverage >= MINIMUM_LEXICAL_COVERAGE
        : semantic >= MINIMUM_SEMANTIC_SCORE || coverage >= 0.5
      const score = semantic === null ? words : 0.7 * semantic + 0.3 * words
      return { ...chunk, score: relevant ? score : 0 }
    })
    .filter((chunk) => chunk.score > 0)
    .sort((left, right) => right.score - left.score || left.chunkIndex - right.chunkIndex)
}

export async function retrieve(
  scope: repository.Scope,
  question: string,
  options: { embeddings?: () => EmbeddingProvider | null; limit?: number; requestId?: string } = {},
) {
  const terms = queryTerms(question)
  const provider = (options.embeddings ?? createEmbeddingProvider)()
  let vector: number[] | undefined
  if (provider) {
    try {
      vector = (await provider.embed([question]))[0]
    } catch {
      // The files are still searchable by their words.
      logKnowledge("query_embedding_failed", { requestId: options.requestId })
    }
  }
  const total = await repository.countChunks(scope)
  const candidates = vector ? await repository.allChunks(scope) : await repository.searchChunks(scope, terms)
  const selected = selectChunks(rankChunks(candidates, terms, { total, vector, model: provider?.model }), options.limit)
  logKnowledge("retrieval", {
    requestId: options.requestId,
    documentId: scope.documentId,
    method: vector ? "semantic" : "full-text",
    terms: terms.length,
    candidates: candidates.length,
    selected: selected.length,
    topScore: selected[0] ? Math.round(selected[0].score * 100) / 100 : 0,
  })
  return selected
}

/** An even spread over every file, for summaries and for building a deck. */
export function sampleChunks(chunks: StoredChunk[], limit: number): StoredChunk[] {
  if (chunks.length <= limit) return chunks
  return Array.from({ length: limit }, (_, index) => chunks[Math.floor(index * chunks.length / limit)])
}
