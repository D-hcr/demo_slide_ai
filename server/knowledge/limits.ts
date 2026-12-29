export const KNOWLEDGE_LIMITS = {
  filesPerPresentation: 30,
  fileNameCharacters: 120,
  pdfPages: 300,
  pptxSlides: 300,
  zipEntries: 3_000,
  /** Total of the XML parts read from one DOCX or PPTX, after decompression. */
  unzippedBytes: 30 * 1024 * 1024,
  extractedCharacters: 800_000,
  imagePixelsPerSide: 8_000,
  chunkTargetTokens: 650,
  chunkMaximumTokens: 800,
  chunkOverlapTokens: 80,
  chunksPerFile: 600,
  chunksPerPresentation: 2_000,
  retrievedChunks: 6,
  generationChunks: 8,
  /** Upper bound of source text in one model request. */
  contextTokens: 3_600,
  generationContextTokens: 4_200,
  /** A file still processing after this long was interrupted. */
  staleProcessingMs: 5 * 60 * 1_000,
} as const
