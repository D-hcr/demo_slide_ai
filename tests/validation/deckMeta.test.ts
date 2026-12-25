import { describe, expect, it } from "vitest"
import { extractDeckMeta } from "../../lib/presentation/meta"

describe("metadata from a chat creation request", () => {
  it.each([
    [
      "Konu: Bulut bilişim temelleri. Hedef kitle: Yeni başlayan. Ton: Anlaşılır. Dil: Türkçe. 9 slaytlık bir sunum hazırla.",
      { topic: "Bulut bilişim temelleri", audience: "Yeni başlayan", tone: "Anlaşılır" },
    ],
    [
      "Konu: \"Güneş Sistemi\"\nHedef kitle: \"Ortaokul\"\nTon: \"Eğlenceli ve anlaşılır\"\nDil: Türkçe\n\n8–10 slaytlık sunum oluştur.",
      { topic: "Güneş Sistemi", audience: "Ortaokul", tone: "Eğlenceli ve anlaşılır" },
    ],
    ["konu: Node.js ile API, hedef kitle: geliştiriciler, ton: teknik", { topic: "Node.js ile API", audience: "geliştiriciler", tone: "teknik" }],
    ["İklim değişikliği hakkında 8 slaytlık sunum hazırla", { topic: "İklim değişikliği" }],
    [
      "Üniversite öğrencileri için samimi bir dille siber güvenlik sunumu",
      { audience: "Üniversite öğrencileri", tone: "samimi" },
    ],
  ])("reads %s", (text, expected) => {
    expect(extractDeckMeta(text)).toEqual(expected)
  })

  it("invents nothing when the request names only a topic", () => {
    expect(extractDeckMeta("Yapay zeka")).toEqual({})
    expect(extractDeckMeta("Bunun için bir sunum yap")).toEqual({})
  })
})
