/** Puts each document picture on a slide that cites the page it came from. */
import { canonicalizeSlide } from "@/lib/presentation/canonical"
import { withoutPendingImages } from "@/lib/presentation/imagePolicy"
import { setSlideImage } from "@/lib/presentation/slideEdits"
import type { ImageSource, Slide } from "@/server/validation/schemas"
import type { DocumentImage } from "./documentImages"

const cites = (slide: Slide, image: DocumentImage) => Boolean(slide.sources?.some((source) =>
  source.sourceDocumentId === image.sourceDocumentId
  && (image.page ? source.sourcePage === image.page : source.sourceSlide === image.slide)))

/**
 * A picture needs a side of the slide to itself; only these layouts and lists can
 * give one. A slide that already shows a picture keeps it and takes no other.
 */
const takesPicture = (slide: Slide) => !["title", "section"].includes(slide.type ?? "")
  && !slide.elements?.some((element) => element.type === "image" && !element.hidden && element.imageUrl)
  && Boolean(slide.elements?.some((element) => element.type === "list" || (element.type === "image" && !element.hidden)))

const originOf = (image: DocumentImage): ImageSource => ({
  type: "extracted-from-document",
  sourceDocumentId: image.sourceDocumentId,
  ...(image.page ? { page: image.page } : {}),
  ...(image.slide ? { slide: image.slide } : {}),
})

/**
 * With `rebuild` (slides just written) a slide with a picture is laid out anew as
 * text beside picture; otherwise only its existing picture or list area is used.
 * Slides left without a picture lose their empty picture box.
 */
export function placeDocumentImages(slides: Slide[], images: DocumentImage[], options: { rebuild?: boolean; idFactory?: () => string } = {}) {
  const idFactory = options.idFactory ?? (() => crypto.randomUUID())
  const free = [...images]
  const next = slides.map((slide) => {
    const cover = ["title", "section"].includes(slide.type ?? "")
    const index = cover ? -1 : free.findIndex((image) => cites(slide, image))
    if (index < 0 || (!options.rebuild && !takesPicture(slide))) return withoutPendingImages(slide)
    const [image] = free.splice(index, 1)
    if (options.rebuild) {
      const built = canonicalizeSlide({
        ...slide,
        layout: slide.layout === "image-text" ? "image-text" : "text-image",
        imageUrl: image.url,
        imagePrompt: "",
        visualBrief: undefined,
        elements: undefined,
      }, idFactory)
      return {
        ...built,
        elements: built.elements?.map((element) => element.imageUrl === image.url ? { ...element, imageSource: originOf(image) } : element),
      }
    }
    return setSlideImage(slide, image.url, image.fileName, idFactory(), originOf(image)) ?? withoutPendingImages(slide)
  })
  return { slides: next, placed: images.length - free.length }
}

export function imageReport(found: number, placed: number) {
  if (!found) {
    return "Dokümanlarınızdan kullanılabilir bir görsel çıkaramadım (PDF ve PPTX içine gömülü görseller desteklenir). Slaytlar metin düzeninde; yeni görsel üretilmedi."
  }
  return `Dokümanlarınızdaki ${found} görselin ${placed} tanesini, geldiği sayfayı kaynak gösteren slaytlara yerleştirdim. Diğer slaytlar metin düzeninde; yeni görsel üretilmedi.`
}
