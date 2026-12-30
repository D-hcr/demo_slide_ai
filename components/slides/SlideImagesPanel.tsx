"use client"

import type { KnowledgeFile } from "@/lib/knowledge/shared"
import { assetImageSource, imageSourceOf } from "@/lib/presentation/slideEdits"
import type { ImageSource, PresentationElement, Slide } from "@/types/slide"

const SOURCE_LABELS: Record<ImageSource["type"], string> = {
  generated: "AI üretimi",
  "extracted-from-document": "Dokümandan",
  "user-uploaded": "Yüklenen",
  fallback: "Görsel yok",
}

function sourceLabel(source: ImageSource | undefined, type: ImageSource["type"]) {
  const place = source?.page ? ` · sayfa ${source.page}` : source?.slide ? ` · slayt ${source.slide}` : ""
  return `${SOURCE_LABELS[type]}${place}`
}

function Thumbnail({ url }: { url?: string }) {
  return url
    // The owner-only address cannot go through the Next image optimiser.
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={url} alt="" className="h-10 w-14 shrink-0 rounded border border-line object-cover" />
    : <span aria-hidden="true" className="h-10 w-14 shrink-0 rounded border border-dashed border-line" />
}

/** The pictures of the open slide and every picture file of the presentation. */
export default function SlideImagesPanel({
  slide,
  assets,
  disabled,
  onUpload,
  onReplace,
  onHide,
  onShow,
  onRemove,
  onLayer,
  onSelect,
  onUseAsset,
}: {
  slide: Slide
  assets: KnowledgeFile[]
  disabled?: boolean
  onUpload: () => void
  onReplace: (elementId: string) => void
  onHide: (elementId: string) => void
  onShow: (elementId: string) => void
  onRemove: (elementId: string) => void
  onLayer: (elementId: string, direction: "front" | "back") => void
  onSelect: (elementId: string) => void
  onUseAsset: (file: KnowledgeFile) => void
}) {
  // A removed picture without an address or a prompt has nothing left to show.
  const pictures = (slide.elements ?? []).filter((element): element is PresentationElement =>
    element.type === "image" && Boolean(!element.hidden || element.imageUrl))
  const button = "ui-btn !px-1.5 !py-0.5 text-xs"

  return (
    <section aria-label="Görseller" className="space-y-3 border-t border-line p-5">
      <div className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Görseller</div>
      <button type="button" className="ui-btn w-full" disabled={disabled} onClick={onUpload}>Görsel yükle</button>

      {pictures.length ? (
        <ul aria-label="Bu slayttaki görseller" className="space-y-2">
          {pictures.map((element, index) => (
            <li key={element.id} className="space-y-1.5 rounded-lg border border-line bg-subtle p-2">
              <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => onSelect(element.id)} disabled={element.hidden}>
                <Thumbnail url={element.imageUrl} />
                <span className="min-w-0 text-xs text-ink-2">
                  <span className="block truncate font-medium text-ink">{element.altText || `Görsel ${index + 1}`}</span>
                  <span className="block">{sourceLabel(element.imageSource, imageSourceOf(element))}{element.hidden ? " · gizli" : ""}</span>
                </span>
              </button>
              <div className="flex flex-wrap gap-1">
                <button type="button" className={button} disabled={disabled} onClick={() => onReplace(element.id)}>Değiştir</button>
                {element.hidden
                  ? <button type="button" className={button} disabled={disabled} onClick={() => onShow(element.id)}>Geri getir</button>
                  : (
                    <>
                      <button type="button" className={button} disabled={disabled} onClick={() => onHide(element.id)}>Gizle</button>
                      <button type="button" className={button} disabled={disabled} onClick={() => onLayer(element.id, "front")}>Öne</button>
                      <button type="button" className={button} disabled={disabled} onClick={() => onLayer(element.id, "back")}>Arkaya</button>
                      <button type="button" className={`${button} text-danger`} disabled={disabled} onClick={() => onRemove(element.id)}>Kaldır</button>
                    </>
                  )}
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted">Bu slaytta görsel yok; metin tüm alanı kullanıyor.</p>}

      {assets.length ? (
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-ink-2">Sunumdaki görsel dosyaları</div>
          <ul aria-label="Sunumdaki görsel dosyaları" className="max-h-48 space-y-1 overflow-y-auto">
            {assets.map((file) => (
              <li key={file.id} className="flex items-center gap-2 text-xs">
                <Thumbnail url={file.url} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink" title={file.fileName}>{file.fileName}</span>
                  <span className="block text-muted">{sourceLabel(assetImageSource(file.fileName), assetImageSource(file.fileName).type)}</span>
                </span>
                <button type="button" className={button} disabled={disabled} onClick={() => onUseAsset(file)}>Slayta ekle</button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
