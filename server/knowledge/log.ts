/** Operational facts only: no file names, no questions and no document text. */
export function logKnowledge(event: string, fields: Record<string, string | number | boolean | undefined>) {
  console.info(JSON.stringify({ component: "knowledge", event, ...fields }))
}
