import { insertionIndex, type InsertPosition } from "@/lib/presentation/insertSlides"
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
  | {
    type: "add_slides"
    count: number
    /** In the slide numbers shown on screen; insertSlides turns it into an index. */
    position: InsertPosition
    topic: string | null
    userInstruction: string
  }
  | { type: "update_slide_title"; slideId: string; edit: TitleEdit }
  | { type: "update_slide_content"; slideId: string }
  | { type: "regenerate_slide_text"; slideId: string }
  | { type: "regenerate_slide_image"; slideId: string }
  | { type: "remove_slide_image"; slideId: string }
  /** Puts a picture the user uploaded on a slide; which file is decided outside. */
  | { type: "attach_slide_image"; slideId: string }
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
// "bu görseli 3 slayta koy", "seçili slayta görsel ekle": only slide references and
// small words may stand between the picture and the verb, so "görsel içeren bir
// slayt ekle" stays a new slide.
const PICTURE_WORD = "(?:görseli|görsel|resmi|resim|fotoğrafı|fotoğraf)"
const ATTACH_FILLER = "(?:bir|de|da|lütfen|buraya|şuraya|oraya|olarak|yeni|bu|şu|seçili|aktif|mevcut|\\d+|(?:inci|ıncı|uncu|üncü|nci|ncı|ncu|ncü)|(?:slayt|slayd|sayfa)(?:a|e|ya|ye|ına|ine|da|de|daki|taki))"
const ATTACH_VERB = "(?:ekle|ekleyin|ekleyelim|eklesene|ekler misin|ekler misiniz|ekleyebilir misin|koy|koyun|koyalım|koyar mısın|koyabilir misin|yerleştir|yerleştirin|yerleştirir misin)"
const ATTACH_IMAGE = new RegExp(
  `(?:^| )${PICTURE_WORD}(?: ${ATTACH_FILLER})* ${ATTACH_VERB}(?= |$)|(?:^| )(?:add|insert|put|place) (?:this |the |that |an? |my )?(?:uploaded |attached )?(?:image|picture)(?= |$)`,
)
const THIS_PICTURE = new RegExp(`(?:^| )bu (?=${PICTURE_WORD} )|(?:^| )(?:add|insert|put|place) this (?:image|picture)`)

/** A wish to put an already uploaded picture somewhere, read without a presentation. */
export function asksToAttachPicture(text: string) {
  const { words } = tokenize(maskQuotes(text.trim()).masked)
  return ATTACH_IMAGE.test(words) && !isConversationalOrNegated(text)
}

/** "Bu görseli …": only meaningful when there is a picture in hand. */
export const asksToAttachThisPicture = (text: string) =>
  asksToAttachPicture(text) && THIS_PICTURE.test(tokenize(maskQuotes(text.trim()).masked).words)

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

// --- add slides ------------------------------------------------------------
// Where a slide goes is decided here, never by the model: a place that is named
// but not understood asks back instead of falling back to the end.
const INSERT_VERB = "(?:eklemek istiyorum|ekle|ekleyin|ekleyelim|eklesene|ekler misin|ekler misiniz|ekleyebilir misin|ekleyebilir misiniz|koy|koyun|koyalım|koyar mısın|koyabilir misin|yerleştir|yerleştirin|insert|add)"
const CREATE_VERB = "(?:oluştur|oluşturun|oluşturur musun)"
/** Things that are put on a slide; naming one means the slide itself is not the object. */
const SLIDE_PART = /(?:^| )(?:metin|metn|madde|görsel|resim|resmi|fotoğraf|not(?!a)|kutu|başlık|başlığ|alt başlı|cümle|kelime|sözcük|ifade|ibare|satır|örnek|paragraf|açıklama|yazı|tablo|grafik|logo|link|bağlantı|kopya|kaynak(?:ça)? (?:ekle|koy))/
const NUMBER_WORD = `\\d+|${Object.keys(WORD_ORDINALS).join("|")}`
const AFTER_WORD = /(?:^| )(?:sonra|sonrasına|ardından|ardına|arkasına|peşine|altına|after)(?= |$)/
const BEFORE_WORD = /(?:^| )(?:önce|öncesine|önüne|before)(?= |$)/
const BETWEEN_WORD = /(?:^| )(?:arasına|arasında|araya)(?= |$)/
const END_WORD = /(?:^| )(?:sona|sonuna|sonda|sonunda|en alta)(?= |$)/
const START_WORD = /(?:^| )(?:başa|başına|başta|başında|başlangıca|en üste)(?= |$)/

/** Words that only say how many or where; anything else is content, not a new slide. */
const INSERT_FILLER = `(?:daha|da|de|bir|yeni|boş|tane|adet|lütfen|sonuna|sona|başa|başına|sonra|sonrasına|önce|öncesine|önüne|arkasına|arasına|araya|ardından|sıraya|numaralı|olarak|en|ile|ve|den|dan|tan|ten|un|ün|in|ın|sunumun|sunuma|sunum|bu|bundan|bunun|buradan|a|an|the|new|after|before|${Object.keys(WORD_NUMBERS).join("|")}|${Object.keys(WORD_ORDINALS).join("|")}|\\d+)`

/** The words without the slide references ("8. slayttan", "bu slayt"). */
function outsideRefs(words: string, refs: SlideRef[]) {
  return [...refs].sort((left, right) => right.start - left.start)
    .reduce((rest, ref) => `${rest.slice(0, ref.start)}${rest.slice(ref.end)}`, words)
    .replace(/\s+/g, " ").trim()
}

const numberValue = (word: string) => WORD_ORDINALS[word] ?? Number(word)

type Placement = { position: InsertPosition } | { problem: string }

function placement(words: string, refs: SlideRef[], deck: SlideDeck, activeIndex: number): Placement | null {
  const total = deck.slides.length
  const missing = (number: number) => ({ problem: `Sunumda ${total} slayt var; ${number}. slayt yok. Sunumda değişiklik yapmadım.` })
  const between = BETWEEN_WORD.test(words)
  const after = AFTER_WORD.test(words)
  const before = BEFORE_WORD.test(words)
  const at = words.match(new RegExp(`(?:^| )(${NUMBER_WORD}) (?:numaralı )?(?:sıraya|sırada|numaraya)(?= |$)`))
    ?? words.match(new RegExp(`(?:^| )(${NUMBER_WORD}) (?:slayt|sayfa)(?:ın)? (?:sırasına|olarak)(?= |$)`))
  let end = END_WORD.test(words)
  let start = START_WORD.test(words)

  const numbers = [...new Set(refs.map((ref) => ref.ordinal))]
  // "8 den sonra" names a slide without the word.
  const bare = words.match(/(?:^| )(\d+) (?:(?:den|dan|ten|tan|in|ın|un|ün|nin|nın) )?(?:sonra|sonrasına|ardından|arkasına|önce|öncesine|önüne)(?= |$)/)
  if (!numbers.length && bare) numbers.push(Number(bare[1]))
  const activeWord = /(?:^| )(?:bundan|bunun|buradan)(?= |$)/.test(words)
  if (!numbers.length && activeWord) numbers.push(activeIndex >= 0 ? activeIndex + 1 : undefined)

  // "8. slaytın sonuna" means after slide 8, "8. slaytın başına" before it.
  const relativeEnd = end && numbers.length === 1
  const relativeStart = start && numbers.length === 1
  if (relativeEnd || relativeStart) end = start = false

  const relations = [between, after, before, Boolean(at), end, start, relativeEnd, relativeStart].filter(Boolean).length
  if (relations > 1) return { problem: "Slaytı tam olarak nereye ekleyeceğimi anlayamadım (örn. “8. slayttan sonra bir slayt ekle”)." }

  if (between) {
    const pair = words.match(new RegExp(
      `(?:^| )(${NUMBER_WORD})(?: (?:slayt|sayfa)[a-zçğıöşü]*)? (?:(?:ve|ile) )?(?:(?:slayt|sayfa) )?(${NUMBER_WORD})`
      + `(?: (?:slayt|sayfa)[a-zçğıöşü]*| (?:un|ün|in|ın|nin|nın))? aras`,
    ))
    const first = pair ? Math.min(numberValue(pair[1]), numberValue(pair[2])) : 0
    const second = pair ? Math.max(numberValue(pair[1]), numberValue(pair[2])) : 0
    if (!pair || second !== first + 1) {
      return { problem: "Araya eklemek için ardışık iki slayt numarası yazın (örn. “8. ve 9. slaytların arasına ekle”)." }
    }
    if (first < 1 || second > total) return missing(first < 1 ? first : second)
    return { position: { kind: "after", slideNumber: first } }
  }
  if (at) {
    const slideNumber = numberValue(at[1])
    if (slideNumber < 1 || slideNumber > total + 1) {
      return { problem: `Sunumda ${total} slayt var; en fazla ${total + 1}. sıraya ekleyebilirim. Sunumda değişiklik yapmadım.` }
    }
    return { position: { kind: "at", slideNumber } }
  }
  if (end) return { position: { kind: "end" } }
  if (start) return { position: { kind: "start" } }
  if (after || before || relativeEnd || relativeStart) {
    const direction = after || relativeEnd ? "sonra" : "önce"
    if (numbers.length !== 1 || numbers[0] === undefined) {
      return { problem: `Hangi slayttan ${direction} ekleyeyim? Lütfen tek bir slayt numarası yazın.` }
    }
    const slideNumber = numbers[0]
    if (slideNumber < 1 || slideNumber > total) return missing(slideNumber)
    return { position: { kind: direction === "sonra" ? "after" : "before", slideNumber } }
  }
  if (numbers.length) {
    const number = numbers[0]
    if (number !== undefined && (number < 1 || number > total)) return missing(number)
    return { problem: `Yeni slaydı ${number ?? "bu"}. slayttan önce mi sonra mı ekleyeyim?` }
  }
  return null
}

/** "X hakkında bir slayt ekle" → X. */
function slideTopic(masked: string, quotes: string[]) {
  // Words that say where the slide goes are cut away, so they are not read as its subject.
  const plain = masked
    .replace(/(?:\d+\s*(?:\.|'?(?:inci|ıncı|uncu|üncü))?\s*)?(?:slay[td]|sayfa)[a-zçğıöşü]*(?:'[a-zçğıöşü]+)?/gi, "|")
    .replace(/(?<![a-zçğıöşü])(?:sonra|sonrasına|ardından|önce|öncesine|önüne|arkasına|arasına|araya|sona|sonuna|başa|başına|sıraya)(?![a-zçğıöşü])/gi, "|")
  const found = capture(plain, /(?:^|\|)\s*(?:(?:bir|yeni|\d+)\s+)*([^|]+?)\s+(?:hakkında|ile ilgili|ilgili|konulu|konusunda|konusunu anlatan|üzerine|başlıklı)(?![a-zçğıöşü])/)
  if (!found) return null
  const quoted = found.match(/qqq(\d+)/)
  return quoted ? quotes[Number(quoted[1])] : found
}

function addSlidesCommand(args: {
  text: string
  masked: string
  quotes: string[]
  words: string
  refs: SlideRef[]
  deck: SlideDeck
  activeIndex: number
}): CommandIntent | null {
  const { words, refs, deck } = args
  const has = (pattern: string) => new RegExp(`(?:^| )${pattern}(?= |$)`).test(words)
  const inserts = has(INSERT_VERB)
  const rest = outsideRefs(words, refs)
  const filler = `(?: ${INSERT_FILLER})*`
  const slideNoun = "(?:slayt|slaytlar|slaytı|slide|slides)"
  // The word "slayt" as the thing to add: the verb follows it (or leads it, in English).
  const noun = new RegExp(`(?:^| )${slideNoun}${filler} (?:${INSERT_VERB}|${CREATE_VERB}|istiyorum)(?= |$)`).test(rest)
    || new RegExp(`(?:^| )(?:${INSERT_VERB}|${CREATE_VERB})${filler} ${slideNoun}(?= |$)`).test(rest)
  // Without the word "slayt", only a named place and nothing else makes it one: "sona ekle".
  const placeOnly = inserts && !args.quotes.length
    && [AFTER_WORD, BEFORE_WORD, BETWEEN_WORD, END_WORD, START_WORD, /(?:sıraya|sırasına)/].some((pattern) => pattern.test(words))
    && (new RegExp(`^(?:(?:${INSERT_FILLER}|${INSERT_VERB}|sayfa|slayt)(?: |$))+$`).test(rest)
      || Boolean(slideTopic(args.masked, args.quotes)) && !SLIDE_PART.test(words))
  const wanted = noun || placeOnly
  // "8. slayt ekle" names a slide number but not where the new one goes.
  const unclear = !noun && inserts && new RegExp(`^(?:(?:${INSERT_FILLER}|${INSERT_VERB})(?: |$))+$`).test(rest)
    && refs.some((ref) => ref.suffix === "" && !ref.active)
  // "9. slaytı sona koy" moves a slide that exists.
  if (!(wanted || unclear) || (!noun && refs.some((ref) => /^[ıiuü]$/.test(ref.suffix)))) return null
  if (DELETE_ANY.test(words)) return none("ambiguous", "Silme ve eklemeyi ayrı komutlarla yazar mısınız?")

  const quantity = `(\\d+|${Object.keys(WORD_NUMBERS).join("|")})`
  const counted = [...words.matchAll(new RegExp(`(?:^| )${quantity} (?:(?:(?:tane|adet|yeni|boş|daha) )*(?:slayt|slaytlar|slide|slides)|tane|adet)(?= |$)`, "g"))]
    .find((match) => !refs.some((ref) => match.index < ref.end && match.index + match[0].length > ref.start))
  const count = counted ? WORD_NUMBERS[counted[1]] ?? Number(counted[1]) : 1
  if (count < 1 || count > 10 || (!counted && has("(?:slaytlar|slides)"))) {
    return none("ambiguous", "Tek seferde 1 ile 10 arasında slayt ekleyebilirim. Kaç slayt ekleyeyim?")
  }

  // "8. ve 9. slayttan sonra" names two places at once.
  if (/\d+\s*\.?\s*(?:ve|ile|,|-)\s*\d+\s*\.?\s*(?:slay[td]|sayfa)/i.test(args.masked) && !BETWEEN_WORD.test(words)) {
    return none("ambiguous", "Hangi slaytın yanına ekleyeceğimi anlayamadım. Tek bir numara ya da “8 ile 9 arasına” yazın.")
  }
  const placed = placement(words, refs, deck, args.activeIndex) ?? { position: { kind: "end" as const } }
  if ("problem" in placed) return none("ambiguous", placed.problem)
  if (insertionIndex(placed.position, deck.slides.length) === null) {
    return none("ambiguous", "Belirttiğiniz konum sunumda yok; değişiklik yapmadım.")
  }
  return {
    type: "add_slides",
    count,
    position: placed.position,
    topic: slideTopic(args.masked, args.quotes),
    userInstruction: args.text,
  }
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
  if (/(?:^| )(?:görseli|resmi|fotoğrafı) geri (?:getir|yükle|al|ekle|getirin)/.test(words)) {
    return none("unsupported", "Gizlenen görseli Inspector’daki “Görseller” bölümünden “Geri getir” ile açabilirsiniz; kaldırılan görsel için “geri al” yazın veya dosya listesinden yeniden ekleyin.")
  }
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

  // --- add slides ----------------------------------------------------------
  const added = addSlidesCommand({ text: trimmed, masked, quotes, words, refs, deck, activeIndex })
  if (added) return added

  // --- theme ---------------------------------------------------------------
  if (/(?:^| )(?:tema|theme)/.test(words)) {
    const themeName = themeFrom(words)
    if (themeName) return { type: "set_theme", themeName }
    return none("ambiguous", "Hangi temayı istersiniz: Modern, Editorial, Education, Corporate, Dark veya Minimal?")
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
  if (/(?:görsel|resim|resmi|fotoğraf|image|picture)/.test(words) && !/(?:layout|düzen(?!le)|yerleşim)/.test(words)) {
    if (ATTACH_IMAGE.test(words) && !DELETE_ANY.test(words)) {
      // Without a number or "bu/seçili slayt" nothing is changed.
      if (!target) return none("ambiguous", "Görseli hangi slayta ekleyeyim? Örn. “5. slayta bu görseli ekle” veya “seçili slayta görsel ekle”.")
      return { type: "attach_slide_image", slideId: target.id }
    }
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
