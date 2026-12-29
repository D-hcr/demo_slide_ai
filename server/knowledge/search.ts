/** Text folding shared by stored chunks and questions, so both sides always match. */
const STOPWORDS = new Set(("acaba ama ancak bana bazi belge belgede belgeye ben bir biraz biri bize bu buna bunda bunu bunlar cevap cok cunku da daha de defa den diye dosya dosyada dosyaya dokuman dokumanda dokumana gibi gore hakkinda hakkindaki hangi hangisi hem hep her hic icin icinde ile ilgili ise kac kadar kaynak kaynakta ki kim kimdir mi misin mu musun nasil ne neden nedir neler nelerdir neydi nicin o olan olarak oldu oldugu olur ona onu onlar sen siz soyle su sunu tum uzerine ve veya ya yani yazan yaziyor yer yine anlat anlatir anlatiyor acikla aciklar listele ozetle ozet lutfen var yok mudur midir " +
  "a an and are as at be by can could do does for from how in is it of on or please tell that the their this to was were what when where which who why with document file source explain list summarize summarise").split(" "))

export function foldText(value: string) {
  return value
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

/**
 * Content words, cut to a prefix. Turkish piles suffixes on a word
 * ("gezegenlerin"), so comparing prefixes works where a language stemmer is absent.
 */
export function contentStems(text: string) {
  return foldText(text)
    .split(" ")
    .filter((word) => (word.length > 2 || /^\d+$/.test(word)) && !STOPWORDS.has(word))
    .map((word) => /^\d+$/.test(word) || word.length <= 4 ? word : word.slice(0, Math.max(4, Math.min(word.length - 1, 6))))
}

export function queryTerms(question: string) {
  return [...new Set(contentStems(question))].slice(0, 16)
}

/** A tsquery that can only contain letters and digits from the question. */
export function toTsQuery(terms: string[]) {
  return terms.map((term) => `${term}:*`).join(" | ")
}
