import type { SlideDeck, SlideLayout } from "@/server/validation/schemas"

/**
 * Deterministic intent classifier for chat commands.
 *
 * Safety rules, in order of importance:
 *  - A slide is deleted only when a slide reference is the direct object of an
 *    explicit delete verb. "Delete something ON a slide" never deletes a slide.
 *  - No slide reference is ever guessed. "bu slayt" needs the active slide.
 *  - Conversation, negation and ambiguity never mutate.
 */
export type CommandIntent =
  | { type: "add_slides"; count: number; insertAt: number }
  | { type: "update_slide_title"; slideId: string; edit: TitleEdit }
  | { type: "update_slide_content"; slideId: string }
  | { type: "regenerate_slide_text"; slideId: string }
  | { type: "regenerate_slide_image"; slideId: string }
  | { type: "remove_slide_image"; slideId: string }
  | { type: "add_text_box"; slideId: string; text?: string }
  | { type: "duplicate_slide"; slideId: string }
  | { type: "delete_slide"; slideId: string }
  | { type: "restore_slide"; ordinal?: number; titleQuery?: string }
  | { type: "move_slide"; slideId: string; toIndex: number }
  | { type: "set_theme"; themeName: SlideDeck["themeName"] }
  | { type: "set_layout"; slideId: string; layout: SlideLayout }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "none"; reason: "conversation" | "negated" | "ambiguous" | "unsupported"; message: string }
  | { type: "model"; scope: "all-titles" | "reorder" | "general"; slideId?: string }

export type TitleEdit =
  | { kind: "set"; value: string }
  | { kind: "remove"; phrase: string }
  | { kind: "replace"; from: string; to: string }
  | { kind: "clear" }
  | { kind: "generate" }

type SlideRef = {
  /** 1-based position shown in the UI; undefined for "bu slayt" without context. */
  ordinal?: number
  active?: boolean
  suffix: string
  explicitOrdinal: boolean
  start: number
  end: number
}

const WORD_NUMBERS: Record<string, number> = {
  bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, altı: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10,
}
const WORD_ORDINALS: Record<string, number> = {
  birinci: 1, ikinci: 2, üçüncü: 3, dördüncü: 4, beşinci: 5,
  altıncı: 6, yedinci: 7, sekizinci: 8, dokuzuncu: 9, onuncu: 10,
}

const DELETE_VERB = "(?:sil|silin|siliniz|silelim|silsene|silinsin|silebilirsin|siler misin|siler misiniz|silebilir misin|silebilir misiniz|silmeni istiyorum|kaldır|kaldırın|kaldıralım|kaldırsana|kaldırılsın|kaldırır mısın|kaldırır mısınız|kaldırabilir misin|kaldırmanı istiyorum|yok et|yok eder misin|delete|remove)"
const ADD_VERB = "(?:ekle|ekleyin|ekleyelim|eklesene|ekler misin|ekleyebilir misin|oluştur|oluşturun|oluşturur musun|add|insert)"
// The picture itself has to be the object: "görseldeki yazıyı kaldır" is something else.
const REMOVE_IMAGE = new RegExp(
  `(?:^| )(?:görseli|görselini|görsel|resmi|resmini|resim|fotoğrafı|fotoğrafını|fotoğraf)(?: (?:lütfen|tamamen|komple))? (?:${DELETE_VERB}|çıkar|çıkarın)(?= |$)|(?:^| )(?:remove|delete) (?:the |this )?(?:image|picture)(?= |$)`,
)
const CHANGE_VERB = /(?:^| )(?:yenile|yenileyin|yeniler misin|değiştir|değiştirin|değiştirir misin|güncelle|güncelleyin|güncelleştir|yap|yapın|yapar mısın|olsun|yaz|yazın|kısalt|uzat|sadeleştir|düzelt|iyileştir|zenginleştir|detaylandır|özetle|dönüştür|düzenle|çevir|üret|ayarla|kalsın|ekle|change|update|rename|rewrite|regenerate|shorten|make)(?= |$)/
const DELETE_ANY = new RegExp(`(?:^| )(?:${DELETE_VERB}|temizle|boşalt|çıkar|çıkarın)(?= |$)`)
const ADD_ANY = new RegExp(`(?:^| )${ADD_VERB}(?= |$)`)

const CONVERSATION_WORDS = new Set(
  ("hayır hayir yok yoo evet tamam tamamdır peki olur şu su an anda için şimdilik simdilik şimdi değil vazgeçtim vazgeç " +
    "istemiyorum istemedim gerek boşver boş ver iptal dur bekle böyle kalsın dursun sağol sağ ol teşekkürler teşekkür ederim " +
    "ok okey okay no thanks harika güzel süper daha sonra belki bilmiyorum merhaba selam").split(" "),
)

const NEGATED = /(?:silme|silmeyin|silmesin|kaldırma|kaldırmayın|çıkarma|ekleme|eklemeyin|oluşturma|değiştirme|değiştirmeyin|güncelleme|yenileme|taşıma|çoğaltma|kopyalama|yapma|dokunma|geri alma|getirme)(?= (?:lütfen )?\||(?: lütfen)? ?$)/

function lower(value: string) {
  return value.toLocaleLowerCase("tr-TR").replace(/[’‘]/g, "'")
}

/** Quoted literals are masked so words inside a title can never act as verbs. */
function maskQuotes(text: string) {
  const quotes: string[] = []
  const masked = text.replace(/“([^”]*)”|"([^"]*)"|«([^»]*)»|(^|\s)'([^']+)'(?=\s|$|[.,!?])/g,
    (match: string, a?: string, b?: string, c?: string, lead?: string, d?: string) => {
      const value = (a ?? b ?? c ?? d ?? "").trim()
      if (!value) return match
      quotes.push(value)
      return `${lead ?? ""} qqq${quotes.length - 1} `
    })
  return { masked, quotes }
}

/** Lower-cased words separated by single spaces; clause breaks become "|" in `clauses`. */
function tokenize(masked: string) {
  const normalized = lower(masked).replace(/slayd/g, "slayt")
  const clauses = normalized
    .split(/[.!?;,\n]+(?!\s*(?:slayt|sayfa|inci|ıncı|uncu|üncü))/)
    .map((part) => part.replace(/[^a-z0-9çğıöşüâîû]+/g, " ").trim())
    .filter(Boolean)
  return { words: clauses.join(" "), clauses: clauses.join(" | ") }
}

function findSlideRefs(normalized: string, words: string, slideCount: number, hasActive: boolean, activeOrdinal?: number) {
  const refs: SlideRef[] = []
  const overlaps = (start: number, end: number) => refs.some((ref) => start < ref.end && end > ref.start)
  const scan = (pattern: RegExp, read: (match: RegExpExecArray) => Omit<SlideRef, "start" | "end"> | null) => {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(words))) {
      const lead = match[0].startsWith(" ") ? 1 : 0
      const start = match.index + lead
      const end = match.index + match[0].length
      const value = read(match)
      if (value && !overlaps(start, end)) refs.push({ ...value, start, end })
    }
  }
  // "9. slayt", "9'uncu slayt"
  const explicit = new Set<number>()
  lower(normalized).replace(/slayd/g, "slayt").replace(
    /(\d+)\s*(?:\.|'?\s*(?:inci|ıncı|uncu|üncü|nci|ncı|ncu|ncü))\s*(?:slayt|sayfa)/g,
    (match: string, value: string) => { explicit.add(Number(value)); return match },
  )
  scan(/(?:^| )(\d+) (?:(?:inci|ıncı|uncu|üncü|nci|ncı|ncu|ncü) )?(?:slayt|sayfa)([a-zçğıöşü]*)/g, (match) => {
    const ordinal = Number(match[1])
    const isExplicit = explicit.has(ordinal)
    // "2 slayt" (no dot, no case suffix) is a quantity, not a position.
    if (!isExplicit && !match[2]) return null
    return { ordinal, suffix: match[2], explicitOrdinal: isExplicit }
  })
  scan(/(?:^| )(?:slayt|sayfa|slide) (\d+)(?: (?:i|ı|u|ü|yi|yı|yu|yü|in|ın|de|da))?(?= |$)/g, (match) => ({
    ordinal: Number(match[1]),
    suffix: / (?:i|ı|u|ü|yi|yı|yu|yü)$/.test(match[0]) ? "ı" : "",
    explicitOrdinal: true,
  }))
  scan(new RegExp(`(?:^| )(${Object.keys(WORD_ORDINALS).join("|")}|ilk|son|sonuncu) (?:slayt|sayfa)([a-zçğıöşü]*)`, "g"), (match) => ({
    ordinal: match[1] === "ilk" ? 1 : match[1] === "son" || match[1] === "sonuncu" ? slideCount : WORD_ORDINALS[match[1]],
    suffix: match[2],
    explicitOrdinal: true,
  }))
  scan(/(?:^| )(?:bu|şu|aktif|seçili|mevcut|this) (?:slayt|sayfa|slide)([a-zçğıöşü]*)/g, (match) => ({
    ordinal: hasActive ? activeOrdinal : undefined,
    active: true,
    suffix: match[1],
    explicitOrdinal: true,
  }))
  return refs.sort((left, right) => left.start - right.start)
}

const none = (
  reason: "conversation" | "negated" | "ambiguous" | "unsupported",
  message: string,
): CommandIntent => ({ type: "none", reason, message })

const NOTHING_CHANGED = "Tamam, sunumda hiçbir değişiklik yapmadım."

/** Messages that must never generate or modify anything, even on an empty deck. */
export function isConversationalOrNegated(text: string) {
  const { masked } = maskQuotes(text.trim())
  const { words, clauses } = tokenize(masked)
  if (!words) return true
  if (words.split(" ").every((word) => CONVERSATION_WORDS.has(word))) return true
  if (/(?:^| )(?:vazgeçtim|istemiyorum)(?= |$)/.test(words)) return true
  return NEGATED.test(clauses) || /(?:^| )sakın(?= |$)/.test(words)
}

function cleanLiteral(value: string) {
  return value
    .replace(/^[\s:'"“”«»-]+|[\s'"“”«»,;:-]+$/g, "")
    .replace(/\.+$/, "")
    .trim()
}

/** Extracts an unquoted value from the original (case preserved) text. */
function capture(text: string, pattern: RegExp) {
  const haystack = lower(text)
  if (haystack.length !== text.length) return undefined
  const match = pattern.exec(haystack)
  if (!match?.[1]) return undefined
  const start = match.index + match[0].indexOf(match[1])
  return cleanLiteral(text.slice(start, start + match[1].length)) || undefined
}

function titleEdit(text: string, masked: string, quotes: string[], words: string): TitleEdit | null {
  const literal = (value: string | undefined) => {
    if (!value) return undefined
    const quoted = value.match(/^qqq(\d+)$/)
    return quoted ? quotes[Number(quoted[1])] : value
  }
  const value = (pattern: RegExp) => literal(capture(masked, pattern))
  const removes = DELETE_ANY.test(words)

  const replaceFrom = value(/(?:başlığında(?:ki)?|başlıkta(?:ki)?)?\s*(qqq\d+)\s+(?:yazısı |ifadesi )?yerine/)
  if (replaceFrom) {
    const to = value(/yerine\s+(.+?)\s+(?:yaz|yap|koy|olsun|ekle)/)
    if (to) return { kind: "replace", from: replaceFrom, to }
  }

  const keep = value(/(?:sadece|yalnızca|yalnız)\s+(.+?)\s+(?:kalsın|olsun|yazsın)/)
  if (keep) return { kind: "set", value: keep }

  // Drop the slide reference and location words so only the phrase itself is left.
  const bare = masked
    .replace(/(?:(?:\d+\s*(?:\.|'?(?:inci|ıncı|uncu|üncü))?|bu|şu|son|ilk)\s*(?:slay[td]|sayfa)|slay[td])[a-zçğıöşü]*(?:'[a-zçğıöşü]+)?/gi, " ")
    .replace(/(?:başlı(?:kta|ğında|ğından)\s*(?:yazan|geçen|ki)?|başlıktaki|başlığındaki)/gi, " ")
    .trim()
  const removedPhrase = literal(capture(bare, /^(?:yazan\s+)?(.+?)\s+(?:yazısını|ifadesini|kelimesini|sözünü|kısmını|ibaresini|ekini)/))
  if (removes && removedPhrase) return { kind: "remove", phrase: removedPhrase }
  const quotedRemoval = value(/(qqq\d+)\s*(?:yazısını\s+|ifadesini\s+|'?[yn]?[ıiuü]\s+)?(?:kaldır|sil|çıkar)/)
  if (quotedRemoval) return { kind: "remove", phrase: quotedRemoval }
  if (removes) {
    if (/(?:^| )başlı(?:ğı|ğını|k) (?:lütfen |tamamen )?(?:sil|silin|kaldır|kaldırın|temizle|boşalt|yok et)(?= |$)/.test(words)) {
      return { kind: "clear" }
    }
    return null
  }

  const set =
    value(/(?:başlığı(?:nı|na)?|başlık|title)\s*(?:olarak|:)?\s+(.+?)\s+(?:olarak\s+(?:değiştir|güncelle|ayarla)|olarak|yap|yapın|yapar mısın|olsun|yaz|yazın)(?=$|[\s.!,])/) ??
    value(/(?:başlığı(?:nı|na)?|başlık)\s*(?:olarak|:)?\s+(qqq\d+)/) ??
    value(/(qqq\d+)\s+(?:başlığı(?:nı)?\s+)?(?:yap|olsun|yaz)/)
  // "daha kısa yap" is a request for a new title, not a literal title.
  if (set && !/^(?:daha|biraz|çok)(?= )|^(?:kısa|uzun|sade|net|çarpıcı|profesyonel|anlaşılır|etkileyici)$/.test(lower(set))) {
    return { kind: "set", value: set }
  }
  if (quotes.length === 1 && CHANGE_VERB.test(words)) return { kind: "set", value: quotes[0] }
  return CHANGE_VERB.test(words) ? { kind: "generate" } : null
}

function themeFrom(words: string): SlideDeck["themeName"] | undefined {
  const names: Array<[RegExp, SlideDeck["themeName"]]> = [
    [/modern/, "Modern"],
    [/editorial|editöryal|editoryal|dergi/, "Editorial"],
    [/education|eğitim/, "Education"],
    [/corporate|kurumsal/, "Corporate"],
    [/dark|koyu|karanlık/, "Dark"],
    [/minimal|sade/, "Minimal"],
  ]
  return names.find(([pattern]) => pattern.test(words))?.[1]
}

function layoutFrom(words: string): SlideLayout | undefined {
  const layouts: Array<[RegExp, SlideLayout]> = [
    [/karşılaştır|comparison/, "comparison"],
    [/zaman|timeline/, "timeline"],
    [/süreç|process/, "process"],
    [/kart|cards/, "cards-grid"],
    [/tam görsel|full bleed|full image/, "full-image"],
    [/görsel sol|solda görsel|görsel metin/, "image-text"],
    [/görsel sağ|sağda görsel|metin görsel/, "text-image"],
    [/özet|summary/, "summary"],
    [/istatistik|statistics/, "statistics"],
    [/alıntı|quote/, "quote-fact"],
  ]
  return layouts.find(([pattern]) => pattern.test(words))?.[1]
}

export function classifyCommand(
  text: string,
  deck: SlideDeck,
  context: { activeSlideId?: string } = {},
): CommandIntent {
  const trimmed = text.trim()
  const { masked, quotes } = maskQuotes(trimmed)
  const { words } = tokenize(masked)

  if (isConversationalOrNegated(trimmed)) {
    const negated = !words.split(" ").every((word) => CONVERSATION_WORDS.has(word))
    return none(negated ? "negated" : "conversation", NOTHING_CHANGED)
  }
  if (/(?:^| )(?:nasıl|neden|ne olur|kaç)(?= |$)/.test(words) || /(?:^| )(?:miyim|mıyım|muyum|müyüm)$/.test(words)) {
    return none("conversation", "Bunu bir soru olarak algıladım; sunumda değişiklik yapmadım. Bir değişiklik istiyorsanız komut olarak yazın (örn. “9. slaytı sil”).")
  }
  if (/(?:^| )(?:pdf|pptx|powerpoint)/.test(words) && /indir|aktar|export|dışa/.test(words)) {
    return none("unsupported", "Dosya indirme için araç çubuğundaki PDF veya PPTX düğmesini kullanın. Sunumda değişiklik yapmadım.")
  }

  const activeIndex = deck.slides.findIndex((slide) => slide.id === context.activeSlideId)
  const hasActive = activeIndex >= 0
  const refs = findSlideRefs(masked, words, deck.slides.length, hasActive, hasActive ? activeIndex + 1 : undefined)

  const outOfRange = refs.find((ref) => ref.ordinal !== undefined && (ref.ordinal < 1 || ref.ordinal > deck.slides.length))
  const listed = /\d+\s*\.?\s*(?:ve|ile|,|-)\s*\d+\s*\.?\s*(?:slay[td]|sayfa)/i.test(masked)
  const distinct = [...new Set(refs.map((ref) => ref.ordinal ?? 0))]
  const ref = refs[0]
  const slideAt = (ordinal: number | undefined) => (ordinal ? deck.slides[ordinal - 1] : undefined)

  // --- history -------------------------------------------------------------
  const bringsBack = /(?:^| )(?:geri (?:getir|yükle|al|ekle)|geri getirir misin|geri getirin|restore)(?= |$)/.test(words)
    || /(?:^| )(?:silinen|sildiğim|sildiğin) (?:\d+ )?slayt/.test(words)
  const mentionsSlide = /(?:slayt|sayfa|slide)/.test(words)
  if (bringsBack && mentionsSlide) {
    const titleQuery = quotes[0]
    // Restore targets the position a slide had when deleted, which may now be out of range.
    const match = words.match(/(?:^| )(\d+) (?:(?:inci|ıncı|uncu|üncü|nci|ncı|ncu|ncü) )?(?:slayt|sayfa)/)
      ?? words.match(/(?:slayt|sayfa) (\d+)/)
    const word = words.match(new RegExp(`(?:^| )(${Object.keys(WORD_ORDINALS).join("|")}) (?:slayt|sayfa)`))
    const ordinal = match ? Number(match[1]) : word ? WORD_ORDINALS[word[1]] : undefined
    return { type: "restore_slide", ...(ordinal ? { ordinal } : {}), ...(titleQuery ? { titleQuery } : {}) }
  }
  if (/(?:^| )(?:geri al|geri alır mısın|geri alın|undo)(?= |$)/.test(words)) return { type: "undo" }
  if (/(?:^| )(?:ileri al|yinele|redo)(?= |$)/.test(words)) return { type: "redo" }

  // --- theme ---------------------------------------------------------------
  if (/(?:^| )(?:tema|theme)/.test(words)) {
    const themeName = themeFrom(words)
    if (themeName) return { type: "set_theme", themeName }
    return none("ambiguous", "Hangi temayı istersiniz: Modern, Editorial, Education, Corporate, Dark veya Minimal?")
  }

  // --- add slides ----------------------------------------------------------
  const numberWords = Object.keys(WORD_NUMBERS).join("|")
  const addMatch = words.match(new RegExp(
    `(?:^| )((?:(?:\\d+|${numberWords}|tane|adet|yeni|boş|daha) )*)(?:slayt|slide)(?: daha)?(?: (?:sonuna|sona))? ${ADD_VERB}(?= |$)`,
  )) ?? words.match(new RegExp(`(?:^| )${ADD_VERB} ((?:(?:\\d+|${numberWords}|yeni|a) )*)(?:slayt|slides?)(?= |$)`))
    ?? words.match(/(?:^| )((?:(?:\d+|bir|yeni) )*)slayt (?:daha )?(?:istiyorum|ekle)/)
  if (addMatch) {
    if (DELETE_ANY.test(words)) return none("ambiguous", "Silme ve eklemeyi ayrı komutlarla yazar mısınız?")
    const countWord = addMatch[1].trim().split(" ").find((word) => /^\d+$/.test(word) || word in WORD_NUMBERS)
    const count = countWord ? WORD_NUMBERS[countWord] ?? Number(countWord) : 1
    if (count < 1 || count > 10) return none("ambiguous", "Tek seferde 1 ile 10 arasında slayt ekleyebilirim. Kaç slayt ekleyeyim?")
    const relative = ref && /^(?:tan|ten|dan|den)/.test(ref.suffix) && ref.ordinal
    const insertAt = relative
      ? (/(?:^| )önce(?= |$)/.test(words) ? ref.ordinal! - 1 : ref.ordinal!)
      : /(?:^| )(?:başa|başına)(?= |$)/.test(words) ? 0 : deck.slides.length
    if (outOfRange) return none("ambiguous", `Sunumda ${deck.slides.length} slayt var; ${outOfRange.ordinal}. slayt yok.`)
    return { type: "add_slides", count, insertAt }
  }

  const titleWord = /(?:^| |alt)(?:başlı[kğ]|title)/.test(words) && !/(?:^| )alt (?:başlı[kğ])/.test(words)
  const bulkTitles = /(?:^| )(?:tüm|bütün|tum|butun|hepsinin|her)(?= )/.test(words) && /başlı[kğ]/.test(words)
  if (bulkTitles) {
    if (DELETE_ANY.test(words)) return none("ambiguous", "Başlıkları toplu olarak silmiyorum. Yeni başlık isterseniz “tüm başlıkları güncelle” yazın.")
    return { type: "model", scope: "all-titles" }
  }
  if (/(?:^| )(?:tüm|bütün|tum|butun) slayt/.test(words) && DELETE_ANY.test(words)) {
    return none("ambiguous", "Toplu silme yapmıyorum. Silmek istediğiniz slaytı tek tek belirtin.")
  }

  if (outOfRange) return none("ambiguous", `Sunumda ${deck.slides.length} slayt var; ${outOfRange.ordinal}. slayt yok.`)
  if (refs.some((item) => item.active && item.ordinal === undefined)) {
    return none("ambiguous", "Hangi slaytı kastettiğinizi anlayamadım. Lütfen numarasını yazın (örn. “3. slaytı yenile”).")
  }
  const isMove = /(?:^| )(?:taşı|taşır mısın|move)(?= |$)/.test(words)
  if ((distinct.length > 1 || listed) && !isMove) {
    return none("ambiguous", "Aynı anda tek slayt üzerinde işlem yapabiliyorum. Hangi slayt olduğunu tek tek yazar mısınız?")
  }

  const target = slideAt(ref?.ordinal)
  const fallbackTarget = target ?? (hasActive ? deck.slides[activeIndex] : undefined)
  const askWhich = (action: string) => none("ambiguous", `Hangi slaytta ${action}? Lütfen numarasını yazın.`)

  // --- text box ------------------------------------------------------------
  // A text box is a new element, never a rewrite of what the slide already says.
  if (/(?:^| )(?:metin|yazı) (?:kutusu|alanı)|(?:^| )text ?box(?= |$)/.test(words)) {
    if (DELETE_ANY.test(words)) {
      return none("unsupported", "Hiçbir şeyi silmedim. Metin kutusunu canvas üzerinde seçip Inspector'dan silebilirsiniz.")
    }
    if (ADD_ANY.test(words)) {
      if (!fallbackTarget) return askWhich("metin kutusu ekleyeyim")
      return { type: "add_text_box", slideId: fallbackTarget.id, ...(quotes[0] ? { text: quotes[0] } : {}) }
    }
  }

  // --- title ---------------------------------------------------------------
  const phraseRemoval = DELETE_ANY.test(words) && /(?:yazısını|ifadesini|kelimesini|sözünü|ibaresini)|qqq\d/.test(words)
    && !/(?:madde|görsel|resim|not)/.test(words)
  if (titleWord || phraseRemoval || /(?:sadece|yalnızca) .+ kalsın/.test(words)) {
    const edit = titleEdit(trimmed, masked, quotes, words)
    if (!fallbackTarget) return askWhich("başlığı değiştireyim")
    const number = deck.slides.indexOf(fallbackTarget) + 1
    if (!edit) {
      return none("ambiguous", `${number}. slaydın başlığını mı değiştireyim, yoksa slaydı mı sileyim?`)
    }
    if (edit.kind === "remove" && !titleWord && !lower(fallbackTarget.title).includes(lower(edit.phrase))) {
      return none("ambiguous", `${number}. slaydın başlığında “${edit.phrase}” bulunamadı. Neyi değiştirmemi istersiniz?`)
    }
    return { type: "update_slide_title", slideId: fallbackTarget.id, edit }
  }

  // --- image ---------------------------------------------------------------
  if (/(?:görsel|resim|resmi|fotoğraf|image)/.test(words) && !/(?:layout|düzen|yerleşim)/.test(words)) {
    if (DELETE_ANY.test(words)) {
      if (!REMOVE_IMAGE.test(words)) {
        return none("unsupported", "Hiçbir şeyi silmedim. Görselin içindeki öğeleri tek tek kaldıramıyorum; görselin tamamı için “bu slayttaki görseli kaldır” yazabilirsiniz.")
      }
      if (!fallbackTarget) return askWhich("görseli kaldırayım")
      return { type: "remove_slide_image", slideId: fallbackTarget.id }
    }
    // "Make this picture brighter" asks for a new picture; "bigger" is a matter of the box.
    const restyle = /(?:^| )daha(?= )/.test(words) && /(?:^| )(?:yap|yapın|yapar mısın|olsun)(?= |$)/.test(words)
    if (restyle && /(?:^| )(?:büyük|küçük|geniş|dar|büyüt|küçült)(?= |$)/.test(words)) {
      return none("unsupported", "Sunumda değişiklik yapmadım. Görselin boyutunu canvas üzerinde sağ alt köşesinden sürükleyerek değiştirebilirsiniz.")
    }
    if (restyle || /yenile|değiştir|güncelle|üret|oluştur|yeniden|regenerate/.test(words)) {
      if (!fallbackTarget) return askWhich("görseli yenileyeyim")
      return { type: "regenerate_slide_image", slideId: fallbackTarget.id }
    }
  }

  // --- slide content -------------------------------------------------------
  const contentWord = /(?:^| )(?:madde|metin|metn|içeri[kğ]|not|açıklama|alt başlı[kğ]|yazı)/.test(words)
  if (contentWord && (CHANGE_VERB.test(words) || DELETE_ANY.test(words) || ADD_ANY.test(words))) {
    if (!fallbackTarget) return askWhich("içeriği değiştireyim")
    const rewriteOnly = /(?:^| )(?:metin|metn)/.test(words) && /yenile|yeniden/.test(words)
    return { type: rewriteOnly ? "regenerate_slide_text" : "update_slide_content", slideId: fallbackTarget.id }
  }

  // --- layout --------------------------------------------------------------
  if (/(?:layout|düzen(?!le)|yerleşim|yerleşimi)/.test(words)) {
    const layout = layoutFrom(words)
    if (!layout) return none("ambiguous", "Hangi düzeni istersiniz: karşılaştırma, zaman çizelgesi, süreç, kartlar, tam görsel, özet?")
    if (!fallbackTarget) return askWhich("düzeni değiştireyim")
    return { type: "set_layout", slideId: fallbackTarget.id, layout }
  }

  // --- duplicate / move ----------------------------------------------------
  if (/(?:^| )(?:çoğalt|kopyala|duplicate|kopyasını)(?= |$)/.test(words)) {
    if (!fallbackTarget) return askWhich("kopya oluşturayım")
    return { type: "duplicate_slide", slideId: fallbackTarget.id }
  }
  if (isMove) {
    if (!fallbackTarget) return askWhich("taşıma yapayım")
    const from = deck.slides.indexOf(fallbackTarget)
    const destination = words.match(/(\d+) (?:sıraya|sıra|numaraya)/) ?? (refs[1] ? [null, String(refs[1].ordinal)] : null)
    const toIndex = destination ? Number(destination[1]) - 1
      : /yukarı|up/.test(words) ? from - 1
        : /aşağı|down/.test(words) ? from + 1
          : /başa|en üste/.test(words) ? 0
            : /sona|en alta/.test(words) ? deck.slides.length - 1
              : -1
    if (toIndex < 0 || toIndex >= deck.slides.length || toIndex === from) {
      return none("ambiguous", "Slaytı nereye taşıyayım? (yukarı, aşağı veya “3. sıraya”)")
    }
    return { type: "move_slide", slideId: fallbackTarget.id, toIndex }
  }

  // --- delete slide --------------------------------------------------------
  if (DELETE_ANY.test(words)) {
    const filler = "(?: (?:lütfen|tamamen|komple|artık|sunumdan|da|de))*"
    const verbAfter = ref && new RegExp(`^${filler} ${DELETE_VERB}(?: lütfen)?$`).test(words.slice(ref.end))
    const verbBefore = ref && new RegExp(`(?:^| )(?:delete|remove|sil) $`).test(words.slice(0, ref.start))
      && words.slice(ref.end).trim() === ""
    const isObject = ref && (/^[ıiuü]$/.test(ref.suffix) || (ref.suffix === "" && ref.explicitOrdinal))
    if (target && isObject && (verbAfter || verbBefore)) return { type: "delete_slide", slideId: target.id }
    if (fallbackTarget) {
      const number = deck.slides.indexOf(fallbackTarget) + 1
      return none("ambiguous", `${number}. slaydın başlığını mı değiştireyim, yoksa slaydı mı sileyim?`)
    }
    return none("ambiguous", "Neyi silmemi istediğinizden emin olamadım. Bir slayt silmek için “3. slaytı sil” yazın.")
  }

  // --- rewrite the whole slide --------------------------------------------
  if (ref && target && /(?:^| )(?:yenile|yenileyin|yeniler misin|yeniden (?:yaz|üret|oluştur)|regenerate)(?= |$)/.test(words)) {
    return { type: "regenerate_slide_text", slideId: target.id }
  }

  if (/(?:^| )(?:sırala|yer değiştir|reorder)/.test(words)) return { type: "model", scope: "reorder" }

  if (CHANGE_VERB.test(words) || ADD_ANY.test(words)) {
    return { type: "model", scope: "general", ...(fallbackTarget ? { slideId: fallbackTarget.id } : {}) }
  }
  return none("conversation", "Sunumda değişiklik yapmadım. Ne yapmamı istediğinizi yazar mısınız? (örn. “9. slaydın başlığını değiştir”, “sonuna 2 slayt ekle”)")
}
