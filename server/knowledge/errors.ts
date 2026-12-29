/** A processing failure whose message is safe to store and show to the owner. */
export class IngestError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "IngestError"
  }
}
