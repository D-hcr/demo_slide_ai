/**
 * Sits in front of the deck chat. It takes over only what has to be grounded in
 * uploaded files (questions, decks and new text) and the two picture commands;
 * every other command goes to the existing deck chat unchanged.
 */
import { runDeckChatCommand } from "@/lib/deckChat"
import { canonicalizeSlide, synchronizeSlideElements } from "@/lib/presentation/canonical"
import { deckUsesGeneratedImages, imagePolicy, needsGeneratedImage, withoutPendingImages } from "@/lib/presentation/imagePolicy"
import { insertionIndex, insertionMessage, insertSlides } from "@/lib/presentation/insertSlides"
import { languageName, requestedSlideCount } from "@/lib/presentation/meta"
import { assetIdFrom, assetUrl, PICTURE_NEEDS_PRESENTATION, type SourceMode } from "@/lib/knowledge/shared"
import { addSlidePicture, assetImageSource, imageSourceOf, movedPictures, replaceSlidePicture } from "@/lib/presentation/slideEdits"
import { asksToAttachPicture, classifyCommand, isConversationalOrNegated, type CommandIntent } from "@/server/ai/commandRouter"
import { AiError } from "@/server/ai/errors"
import { LIMITS } from "@/server/validation/limits"
import { slideDeckSchema, type Slide, type SlideDeck } from "@/server/validation/schemas"
import { createEmbeddingProvider, ProviderConfigError, type EmbeddingProvider } from "./embeddings"
import {
  answerFromSources,
  citationLines,
  NOT_FOUND_ANSWER,
  slideSources,
  slidesFromSources,
} from "./grounded"
import { buildSourceDeck, DEFAULT_SOURCE_SLIDES, hasUnsupportedNumber, sourceDeckMessage } from "./deck"
import { documentImages } from "./documentImages"
import { KNOWLEDGE_LIMITS } from "./limits"
import { composeNewSlides, type NewSlide } from "./newSlides"
import { imageReport, placeDocumentImages } from "./placeImages"
import * as repository from "./repository"
import { retrieve, sampleChunks } from "./retrieval"
import { blobStore } from "./storage"
import { createVisionProvider, visionTask, type VisionProvider, type VisionTask } from "./vision"

type DeckArgs = Parameters<typeof runDeckChatCommand>[0]
type Result = Awaited<ReturnType<typeof runDeckChatCommand>>

export type WorkspaceArgs = DeckArgs & {
  scope: repository.Scope
  sourceMode?: SourceMode
  embeddings?: () => EmbeddingProvider | null
  vision?: () => VisionProvider
  /** The picture attached in the chat, when the message refers to one. */
  imageId?: string
}

const say = (assistantText: string): Result => ({ assistantText, updatedDeck: null })

const words = (text: string) => text.toLocaleLowerCase("tr-TR").split(/[^\p{L}\p{N}]+/u).filter(Boolean)

const QUESTION_WORDS = new Set([
  "ne", "nedir", "neler", "nelerdir", "neyi", "neye", "hangi", "hangisi", "hangileri", "kim", "kimdir", "kimler",
  "nasıl", "neden", "niçin", "niye", "kaç", "kaçtır", "nerede", "nereye", "var", "mı", "mi", "mu", "mü", "mıdır", "midir",
  "özetle", "özetler", "anlat", "açıkla", "listele", "belirt",
  "what", "how", "why", "which", "who", "when", "where", "summarize", "summarise", "explain", "list",
])

export function isSourceQuestion(text: string) {
  const list = words(text)
  if (list.some((word) => /^(?:slayt|slide|slaydı|slaydın)/.test(word))) return false
  // "Kısaltır mısın?" asks for an edit, not for information.
  if (list.some((word) => /^(?:misin|mısın|musun|müsün|misiniz|mısınız|musunuz|müsünüz)$/.test(word))) {
    return list.some((word) => /^(?:özetler|anlatır|açıklar|listeler|belirtir)$/.test(word))
  }
  return list.some((word) => QUESTION_WORDS.has(word))
}

export function isDocumentDeckRequest(text: string) {
  const value = text.toLocaleLowerCase("tr-TR")
  const source = /(?:doküman|döküman|dosya|belge|pdf|kaynak|rapor)\S*(?:\s+\S+){0,2}?\s+(?:göre|dayanarak|kullanarak)|(?:doküman|döküman|dosya|belge|pdf|kaynak|rapor)\S*(?:dan|den|tan|ten)\b|from (?:the |this |my )?(?:document|file|pdf|source)/
  return source.test(value) && /(?:sunum|slayt|slide|deck|presentation)/.test(value) && /(?:oluştur|hazırla|üret|yap|create|make|build)/.test(value)
}

function requestedCount(text: string, deck: SlideDeck, fallback: number) {
  const inText = text.match(/(\d{1,2})\s*(?:slayt|slide)/i)
  const count = inText ? Number(inText[1]) : requestedSlideCount(deck.meta) ?? fallback
  return Math.min(Math.max(count, 2), LIMITS.generatedSlidesMaximum)
}

async function relevantChunks(args: WorkspaceArgs, query: string, limit: number) {
  return retrieve(args.scope, query, { embeddings: args.embeddings, limit, requestId: args.ai?.requestId })
}

function newSlide(entry: NewSlide, id: string, layout: "text-image" | "image-text", idFactory: () => string): Slide {
  const speakerNotes = [
    ...(entry.objective ? [`Amaç: ${entry.objective}`] : []),
    ...(entry.takeaway ? [`Ana çıkarım: ${entry.takeaway}`] : []),
    ...(entry.example && !hasUnsupportedNumber(entry.example, entry.sources) ? [`Örnek: ${entry.example}`] : []),
    `Kaynaklar:\n${citationLines(entry.sources).join("\n")}`,
  ].join("\n").slice(0, LIMITS.speakerNotesCharacters)
  return canonicalizeSlide({
    id,
    type: "content",
    layout,
    title: entry.title,
    bullets: entry.bullets,
    imagePrompt: entry.imagePrompt,
    visualBrief: entry.imagePrompt || undefined,
    contentSource: "ai",
    sources: slideSources(entry.sources),
    speakerNotes,
    notes: speakerNotes,
  }, idFactory)
}

async function generateDeck(args: WorkspaceArgs, deck: SlideDeck): Promise<Result> {
  const policy = imagePolicy(args.userText)
  const built = await buildSourceDeck({
    scope: args.scope,
    request: policy.rest || args.userText,
    slideCount: requestedCount(args.userText, deck, DEFAULT_SOURCE_SLIDES),
    exactCount: Boolean(/\d{1,2}\s*(?:slayt|slide)/i.test(args.userText) || requestedSlideCount(deck.meta)),
    meta: deck.meta,
    ai: args.ai,
    embeddings: args.embeddings,
    // An empty deck turns any sentence into a deck; one that is not about the files gets no slides.
    requireMatch: !/sunum|slayt|slide|deck|presentation/i.test(args.userText),
  })
  if (!built) return say(NOT_FOUND_ANSWER)
  const idFactory = args.idFactory ?? (() => crypto.randomUUID())
  let slides = built.slides.map((slide) => canonicalizeSlide({ ...slide, id: idFactory() }, idFactory))
  let pictures = ""
  if (policy.documentImages) {
    const images = await documentImages(args.scope)
    const placement = placeDocumentImages(slides, images, { rebuild: true, idFactory })
    slides = placement.slides
    pictures = `\n\n${imageReport(images.length, placement.placed)}`
  } else if (policy.noGeneratedImages) {
    slides = slides.map(withoutPendingImages)
    pictures = "\n\nYeni görsel üretilmedi; slaytlar metin düzeninde."
  }
  const updatedDeck = slideDeckSchema.parse({
    ...deck,
    title: built.title,
    subtitle: undefined,
    meta: { ...deck.meta, topic: built.title.slice(0, LIMITS.topicCharacters) },
    aspectRatio: "16:9",
    slides,
  })
  const replaced = deck.slides.length ? "\n\nÖnceki sunuma “geri al” ile dönebilirsiniz." : ""
  return {
    assistantText: `${sourceDeckMessage(built)}${pictures}${replaced}`,
    updatedDeck,
    focusSlideId: slides[0].id,
  }
}

async function addGroundedSlides(
  args: WorkspaceArgs,
  deck: SlideDeck,
  intent: Extract<CommandIntent, { type: "add_slides" }>,
): Promise<Result> {
  const { count, position } = intent
  if (deck.slides.length + count > LIMITS.slideCount) {
    return say(`Slayt eklemedim: sunum en fazla ${LIMITS.slideCount} slayt olabilir.`)
  }
  const index = insertionIndex(position, deck.slides.length)
  if (index === null) return say("Slayt eklemedim: belirttiğiniz konum sunumda yok.")
  const entries = await composeNewSlides({
    scope: args.scope,
    deck,
    index,
    count,
    topic: intent.topic,
    request: intent.userInstruction,
    ai: args.ai,
    embeddings: args.embeddings,
  })
  if (!entries.length) {
    return say("Slayt eklemedim: yüklediğiniz dokümanlarda bu konuma uygun, kaynağa dayalı bir slayt yazmaya yetecek bilgi bulamadım. Sunum değişmedi.")
  }

  const idFactory = args.idFactory ?? (() => crypto.randomUUID())
  const before = deck.slides[index - 1]?.layout
  let added = entries.map((entry, order) =>
    newSlide(entry, idFactory(), (before === "text-image") === (order % 2 === 0) ? "image-text" : "text-image", idFactory))
  const policy = imagePolicy(args.userText)
  let pictures = ""
  if (policy.documentImages) {
    const images = await documentImages(args.scope)
    const used = new Set(deck.slides.flatMap((slide) => [slide.imageUrl, ...(slide.elements ?? []).map((element) => element.imageUrl)]))
    const free = images.filter((image) => !used.has(image.url))
    const placement = placeDocumentImages(added, free, { rebuild: true, idFactory })
    added = placement.slides
    pictures = imageReport(images.length, placement.placed)
  } else if (policy.noGeneratedImages || !deckUsesGeneratedImages(deck.slides)) {
    added = added.map(withoutPendingImages)
  }
  const inserted = insertSlides(deck.slides, position, added)
  if (!inserted) throw new AiError("AI_INVALID_COMMAND")
  return {
    assistantText: [
      insertionMessage(position, inserted.index, added.length),
      [
        `Başlık: ${added.map((slide) => `“${slide.title}”`).join(", ")}`,
        ...(added.length < count ? [`İstediğiniz ${count} slaytın ${added.length} tanesini hazırlayabildim; kaynaklar fazlasını desteklemedi.`] : []),
      ].join("\n"),
      ...(pictures ? [pictures] : []),
      citationLines(entries.flatMap((entry) => entry.sources)).join("\n"),
    ].join("\n\n"),
    updatedDeck: { ...deck, slides: inserted.slides },
    focusSlideId: added[0].id,
  }
}

/** The speaker notes name the passages the new text rests on. */
function withSourceNotes(slide: Slide, chunks: repository.StoredChunk[]) {
  const own = (slide.speakerNotes ?? slide.notes ?? "").split(/\n?Kaynaklar:\n/)[0]
  const notes = [own, `Kaynaklar:\n${citationLines(chunks).join("\n")}`].filter(Boolean).join("\n").slice(0, LIMITS.speakerNotesCharacters)
  return { speakerNotes: notes, notes }
}

async function rewriteGroundedSlide(args: WorkspaceArgs, deck: SlideDeck, slideId: string): Promise<Result> {
  const target = deck.slides.find((slide) => slide.id === slideId)
  if (!target) throw new AiError("AI_INVALID_COMMAND")
  const chunks = await relevantChunks(args, `${target.title} ${target.bullets.join(" ")} ${args.userText}`, KNOWLEDGE_LIMITS.retrievedChunks)
  const [entry] = await slidesFromSources({
    request: `${args.userText}\nRewrite this one slide: ${JSON.stringify({ title: target.title, bullets: target.bullets })}`,
    chunks,
    count: 1,
    existingTitles: [],
    language: languageName(deck.meta),
    ai: args.ai,
  })
  if (!entry) return say(`${NOT_FOUND_ANSWER} Slaytı değiştirmedim.`)
  const keepTitle = /(madde|metin|metn|yazı|\bnot|açıklama|alt başlı)/.test(args.userText.toLocaleLowerCase("tr-TR"))
  const updated = synchronizeSlideElements(target, {
    ...target,
    title: keepTitle ? target.title : entry.title,
    bullets: entry.bullets.length ? entry.bullets : target.bullets,
    contentSource: "ai",
    sources: slideSources(entry.sources),
    ...withSourceNotes(target, entry.sources),
  })
  return {
    assistantText: [
      "Slaytı dokümanlarınıza göre güncelledim.",
      citationLines(entry.sources).join("\n"),
    ].join("\n\n"),
    updatedDeck: { ...deck, slides: deck.slides.map((slide) => slide.id === updated.id ? updated : slide) },
    focusSlideId: target.id,
  }
}

async function lookAtPicture(args: WorkspaceArgs, task: VisionTask): Promise<Result> {
  const slide = args.deck.slides?.find((item) => item.id === args.activeSlideId)
  const onSlide = assetIdFrom(slide?.imageUrl ?? slide?.elements?.find((element) => element.type === "image")?.imageUrl)
  const file = onSlide
    ? await repository.findOwnedImage(args.scope.userId, onSlide)
    : (await repository.listFiles(args.scope)).find((item) => item.kind === "image" && item.status === "ready")
  const bytes = file ? await blobStore.get(file.storageKey) : null
  if (!file || !bytes) return say("Analiz edilecek bir görsel bulamadım. Önce bir görsel yükleyin.")
  const description = await (args.vision ?? createVisionProvider)().describe({ bytes, mimeType: file.mimeType }, task)
  return say(task === "analyze"
    ? `${file.fileName} görselinin analizi:\n${description}`
    : `${file.fileName} için görsel prompt'u:\n${description}`)
}

/** A picture the user's words refer to: the attached one, or the only one there is. */
function referredPicture(args: WorkspaceArgs, files: repository.FileRecord[]) {
  const images = files.filter((file) => file.kind === "image" && file.status === "ready")
  return args.imageId
    ? images.find((file) => file.id === args.imageId)
    : images.length === 1 ? images[0] : undefined
}

/**
 * "5. slayta bu görseli ekle" and "7. slayttaki görseli değiştir". Returns null for
 * every other message.
 */
function pictureCommand(args: WorkspaceArgs, files: repository.FileRecord[]): Result | null {
  const parsed = slideDeckSchema.safeParse(args.deck)
  if (!parsed.success || !parsed.data.slides.length) {
    return asksToAttachPicture(args.userText) ? say(PICTURE_NEEDS_PRESENTATION) : null
  }
  const deck = parsed.data
  const intent = classifyCommand(args.userText, deck, { activeSlideId: args.activeSlideId })
  const replacing = intent.type === "regenerate_slide_image" && /(?:değiştir|replace)/i.test(args.userText)
  if (intent.type !== "attach_slide_image" && !replacing) return null

  const index = deck.slides.findIndex((slide) => slide.id === (intent as { slideId: string }).slideId)
  const slide = deck.slides[index]
  if (!slide) return null
  const current = slide.elements?.find((element) => element.type === "image" && !element.hidden && element.imageUrl)
  // "Change the picture" without a new one keeps drawing AI pictures, but never over the user's own.
  if (replacing && !args.imageId && (!current || imageSourceOf(current) === "generated")) return null

  const images = files.filter((file) => file.kind === "image" && file.status === "ready")
  const file = replacing && !args.imageId ? undefined : referredPicture(args, files)
  if (!file) {
    return say(!images.length || replacing
      ? "Sunumda hiçbir değişiklik yapmadım. Yeni görseli sohbete ekleyin, sonra aynı komutu tekrar yazın (ya da Inspector’daki “Görsel yükle”yi kullanın)."
      : `Sunumda hiçbir değişiklik yapmadım: ${images.length} görsel var, hangisini kastettiğinizi anlayamadım. Görseli sohbete yeniden ekleyin ya da dosya listesinde “Slayta ekle”ye basın.`)
  }

  const url = assetUrl(file.id)
  const number = index + 1
  if (!replacing && slide.elements?.some((element) => !element.hidden && element.imageUrl === url)) {
    return say(`“${file.fileName}” zaten ${number}. slaytta; sunum değişmedi.`)
  }
  const source = assetImageSource(file.fileName)
  const idFactory = args.idFactory ?? (() => crypto.randomUUID())
  const room = deck.slides.length < LIMITS.slideCount
  const placed = replacing && current
    ? { slide: replaceSlidePicture(slide, current.id, url, file.fileName, source), continuation: undefined }
    : addSlidePicture(slide, url, file.fileName, idFactory(), source, room ? idFactory() : undefined)
  const updated = placed?.slide
  if (!updated) return say(`${number}. slayta daha fazla öğe eklenemiyor; sunum değişmedi.`)
  // A free position is the person's choice; a chat command cannot make it for them.
  if (placed && "overlapping" in placed && placed.overlapping) {
    return say(`${number}. slaytta görseli üst üste bindirmeden koyacak yer yok; sunum değişmedi. Editörde dosya listesinden “Slayta ekle”ye basıp “Serbest konum” onayını verebilirsiniz.`)
  }
  const slides = deck.slides.map((item) => item.id === slide.id ? updated : item)
  const split = placed.continuation
    ? insertSlides(slides, { kind: "after", slideNumber: number }, [placed.continuation])
    : null
  const rearranged = movedPictures(slide, updated)
  return {
    assistantText: replacing && current
      ? `${number}. slayttaki görseli “${file.fileName}” ile değiştirdim. Geri almak için “geri al” yazın.`
      : `“${file.fileName}” görselini ${number}. slayta ekledim; mevcut görseller duruyor.${rearranged ? " Üst üste binmesinler diye yeniden dizildiler." : ""}${split ? ` Metin görselle birlikte sığmadığı için kalan maddeleri ${number + 1}. slayta taşıdım.` : ""}`,
    updatedDeck: { ...deck, slides: split?.slides ?? slides },
    focusSlideId: slide.id,
  }
}

async function answer(args: WorkspaceArgs): Promise<Result> {
  const earlierQuestions = args.messages
    .filter((message) => message.role === "user")
    .slice(-3)
    .map((message) => message.content.slice(0, 300))
  let chunks: repository.StoredChunk[] = await relevantChunks(args, args.userText, KNOWLEDGE_LIMITS.retrievedChunks)
  if (!chunks.length && /(?:özet|summar|genel olarak|ne anlatıyor|neler anlatıyor|hakkında ne)/.test(args.userText.toLocaleLowerCase("tr-TR"))) {
    chunks = sampleChunks(await repository.allChunks(args.scope), KNOWLEDGE_LIMITS.retrievedChunks)
  }
  return say((await answerFromSources({ question: args.userText, chunks, earlierQuestions, ai: args.ai })).text)
}

/** "Use the pictures of the document" on a finished deck: no text is rewritten. */
async function applyDocumentPictures(args: WorkspaceArgs, deck: SlideDeck): Promise<Result> {
  const images = await documentImages(args.scope)
  const shown = new Set(deck.slides.flatMap((slide) => (slide.elements ?? []).map((element) => element.imageUrl)))
  const placement = placeDocumentImages(deck.slides, images.filter((image) => !shown.has(image.url)), { idFactory: args.idFactory })
  // Slides that already had a picture or nothing pending stay exactly as they were.
  const slides = deck.slides.map((slide, index) =>
    placement.slides[index].imageUrl !== slide.imageUrl || slide.elements?.some(needsGeneratedImage)
      ? placement.slides[index]
      : slide)
  if (slides.every((slide, index) => slide === deck.slides[index])) {
    return say(images.length
      ? "Dokümandaki görseller için uygun yeni bir slayt bulamadım; sunum değişmedi."
      : `${imageReport(0, 0)} Sunum değişmedi.`)
  }
  return { assistantText: imageReport(images.length, placement.placed), updatedDeck: { ...deck, slides } }
}

async function grounded(args: WorkspaceArgs, state: { ready: boolean; processing: boolean }): Promise<Result> {
  const base = () => runDeckChatCommand(args)
  const policy = imagePolicy(args.userText)
  const command = policy.noGeneratedImages ? policy.rest : args.userText
  if (command && isConversationalOrNegated(command)) return base()
  const waiting = () => say(state.processing
    ? "Dokümanlarınız hâlâ işleniyor. “Hazır” olduklarında yeniden deneyin."
    : "Hazır durumda bir doküman yok. Dosyayı yeniden yükleyin ya da “Yalnızca kaynaklardan cevapla” seçeneğini kapatın.")

  const parsed = slideDeckSchema.safeParse(args.deck)
  if (!parsed.success) return base()
  const deck = parsed.data
  if (!command) {
    if (!deck.slides.length || !policy.documentImages) return base()
    return state.ready ? applyDocumentPictures(args, deck) : waiting()
  }

  const intent = deck.slides.length
    ? classifyCommand(command, deck, { activeSlideId: args.activeSlideId })
    : null
  // "Dokümana göre 8. slayttan sonra slayt oluştur" adds one slide; it does not rebuild the deck.
  const addsAtPlace = intent?.type === "add_slides" && (intent.position.kind !== "end" || /(?:^|\s)ekle/i.test(command))
  if (isDocumentDeckRequest(args.userText) && !addsAtPlace) return state.ready ? generateDeck(args, deck) : waiting()
  if (isSourceQuestion(command)) return state.ready ? answer(args) : waiting()
  if (!intent) return state.ready ? generateDeck(args, deck) : waiting()

  if (intent.type === "add_slides") return state.ready ? addGroundedSlides(args, deck, intent) : waiting()
  if (intent.type === "update_slide_content" || intent.type === "regenerate_slide_text") {
    return state.ready ? rewriteGroundedSlide(args, deck, intent.slideId) : waiting()
  }
  if (intent.type === "none" && intent.reason === "conversation") return state.ready ? answer(args) : waiting()

  const result = await base()
  const writesText = intent.type === "model" || (intent.type === "update_slide_title" && intent.edit.kind === "generate")
  return result.updatedDeck && writesText
    ? { ...result, assistantText: `${result.assistantText}\nNot: bu değişiklik yüklediğiniz kaynaklara karşı doğrulanmadı.` }
    : result
}

export async function runWorkspaceCommand(args: WorkspaceArgs): Promise<Result> {
  try {
    const task = visionTask(args.userText)
    let files: repository.FileRecord[]
    try {
      files = await repository.listFiles(args.scope)
    } catch (error) {
      // Without the knowledge tables the deck chat works exactly as before.
      if (repository.isMissingTable(error)) return await runDeckChatCommand(args)
      throw error
    }
    if (task) return await lookAtPicture(args, task)
    const picture = pictureCommand(args, files)
    if (picture) return picture

    const documents = files.map((file) => repository.toKnowledgeFile(file)).filter((file) => file.kind === "document")
    const state = {
      ready: documents.some((file) => file.status === "ready"),
      processing: documents.some((file) => file.status === "processing" || file.status === "uploading"),
    }
    if (isDocumentDeckRequest(args.userText) && !state.ready) {
      return say(state.processing
        ? "Dokümanlarınız hâlâ işleniyor. “Hazır” olduklarında yeniden deneyin."
        : "Önce bir doküman yükleyin (PDF, DOCX, PPTX, TXT veya Markdown).")
    }
    const mode: SourceMode = args.sourceMode ?? (state.ready || state.processing ? "sources" : "general")
    // A request for a deck "from the document" is grounded in either mode.
    if (mode === "general" && !isDocumentDeckRequest(args.userText) && !imagePolicy(args.userText).documentImages) {
      return await runDeckChatCommand(args)
    }
    if (!documents.length) return await runDeckChatCommand(args)
    return await grounded(args, state)
  } catch (error) {
    if (error instanceof ProviderConfigError) return say(`Yapılandırma hatası: ${error.message}`)
    throw error
  }
}

/** Reported to the UI so it can say how documents are searched. */
export function searchMethod(): { method: "semantic" | "full-text"; configurationError?: string } {
  try {
    return { method: createEmbeddingProvider() ? "semantic" : "full-text" }
  } catch (error) {
    if (error instanceof ProviderConfigError) return { method: "full-text", configurationError: error.message }
    throw error
  }
}
