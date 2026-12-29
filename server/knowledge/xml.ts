/**
 * A small reader for the XML inside Office files. It only walks tags and text:
 * no DTDs, no entity expansion beyond the built-in ones, no external references.
 */
export type XmlToken =
  | { type: "open"; name: string; attributes: Record<string, string>; selfClosing: boolean }
  | { type: "close"; name: string }
  | { type: "text"; text: string }

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }

export function decodeEntities(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] !== "#") return ENTITIES[entity] ?? whole
    const code = entity[1] === "x" || entity[1] === "X" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1))
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
  })
}

const TOKEN = /<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g
const ATTRIBUTE = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

export function* xmlTokens(xml: string): Generator<XmlToken> {
  for (const match of xml.matchAll(TOKEN)) {
    const [, closing, name, rawAttributes, selfClosing, text] = match
    if (text !== undefined) {
      yield { type: "text", text: decodeEntities(text) }
    } else if (name) {
      if (closing) {
        yield { type: "close", name }
        continue
      }
      const attributes: Record<string, string> = {}
      for (const attribute of rawAttributes.matchAll(ATTRIBUTE)) {
        attributes[attribute[1]] = decodeEntities(attribute[2] ?? attribute[3] ?? "")
      }
      yield { type: "open", name, attributes, selfClosing: selfClosing === "/" }
    }
  }
}
