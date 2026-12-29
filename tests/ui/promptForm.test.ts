import { describe, expect, it } from "vitest"
import { buildGenerationRequest, EMPTY_PRESENTATION_FORM } from "../../lib/api/generation"
import { mergeSplit, splitPrompt } from "../../lib/presentation/parsePrompt"

describe("pasted creation requests", () => {
  it("leaves a short topic alone", () => {
    expect(splitPrompt("Güneş sistemi")).toBeNull()
    expect(splitPrompt("")).toBeNull()
  })

  it("splits labelled text into editable fields", () => {
    const split = splitPrompt("Konu: Güneş sistemi\nHedef kitle: Ortaokul öğrencileri\nTon: Samimi\nDil: İngilizce\nSlayt sayısı: 8\nSon slaytta üç soru olsun.")!
    expect(split).toMatchObject({
      topic: "Güneş sistemi", audience: "Ortaokul öğrencileri", tone: "Samimi", language: "en", slideCount: "8",
    })
    expect(split.instructions).toContain("üç soru")
    expect(split.topic).not.toContain("Hedef")
  })

  it("keeps the topic short when a long paragraph is pasted", () => {
    const split = splitPrompt("Yenilenebilir enerji hakkında 6 slaytlık bir sunum hazırla. Her slaytta kısa maddeler olsun ve sonunda bir özet bulunsun. Güneş ve rüzgâr örneklerine ağırlık ver, teknik terimleri açıkla, gereksiz tekrar yapma.")!
    expect(split.topic).toBe("Yenilenebilir enerji")
    expect(split.slideCount).toBe("6")
    expect(split.instructions).toContain("rüzgâr")
  })

  it("never overwrites what the user already typed", () => {
    const form = { ...EMPTY_PRESENTATION_FORM, audience: "Öğretmenler" }
    expect(mergeSplit(form, { topic: "Uzay", audience: "Öğrenciler", tone: "Samimi" }))
      .toMatchObject({ topic: "Uzay", audience: "Öğretmenler", tone: "Samimi" })
  })

  it("sends a user theme by its ID, not as a built-in name", () => {
    expect(buildGenerationRequest({ ...EMPTY_PRESENTATION_FORM, topic: "Uzay", themeName: "custom:abc" }))
      .toEqual({ topic: "Uzay", language: "tr", customThemeId: "abc" })
  })
})
