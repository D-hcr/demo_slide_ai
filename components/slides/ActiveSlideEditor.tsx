"use client"

import { useState } from "react"
import type { PresentationElement, Slide } from "@/types/slide"
import BulletEditor from "./BulletEditor"
import Select from "@/components/ui/Select"
import { THEME_FONT_KEYS, THEME_FONTS } from "@/lib/theme/customTheme"
import { setSlideTitle } from "@/lib/presentation/canonical"
import { LAYOUT_OPTIONS } from "@/lib/presentation/layouts"
import { changeSlideLayout, imageSourceOf } from "@/lib/presentation/slideEdits"
import { sourceLocation } from "@/lib/knowledge/shared"
import { LIMITS } from "@/server/validation/limits"

interface Props {
  slide: Slide
  selectedElementId: string | null
  onSelectElement: (id: string | null) => void
  onChange: (updated: Slide) => void
  onRegenerateText: () => Promise<void>
  onRegenerateImagePrompt: () => Promise<void>
  onAddPicture?: () => void
}

export default function ActiveSlideEditor({
  slide,
  selectedElementId,
  onSelectElement,
  onChange,
  onRegenerateText,
  onRegenerateImagePrompt,
  onAddPicture,
}: Props) {
  const [loadingText, setLoadingText] = useState(false)
  const [loadingPrompt, setLoadingPrompt] = useState(false)

  async function regenerateText() {
    try {
      setLoadingText(true)
      await onRegenerateText()
    } finally {
      setLoadingText(false)
    }
  }

  async function regenerateImagePrompt() {
    try {
      setLoadingPrompt(true)
      await onRegenerateImagePrompt()
    } finally {
      setLoadingPrompt(false)
    }
  }

  const layoutValue = slide.layout ?? "text-image"
  const selectedElement = (slide.elements ?? []).find((element) => element.id === selectedElementId) ?? null

  function replaceElement(updated: PresentationElement) {
    onChange({
      ...slide,
      elements: (slide.elements ?? []).map((element) => element.id === updated.id ? updated : element),
    })
  }

  function updateTitle(title: string) {
    onChange(setSlideTitle(slide, title))
  }

  function updateBullets(bullets: string[]) {
    const list = (slide.elements ?? []).find((element) => element.type === "list")
    onChange({
      ...slide,
      bullets,
      elements: list
        ? (slide.elements ?? []).map((element) => element.id === list.id ? { ...element, items: bullets } : element)
        : slide.elements,
    })
  }

  function updateSubtitle(subtitle: string) {
    const current = slide.subtitle ?? ""
    const subtitleElement = (slide.elements ?? []).find((element) => element.type === "text" && element.text === current)
    const nextElements = subtitleElement
      ? (slide.elements ?? []).map((element) => element.id === subtitleElement.id ? { ...element, text: subtitle } : element)
      : subtitle
        ? [...(slide.elements ?? []), {
            id: `client-new-${crypto.randomUUID()}`,
            type: "text" as const,
            x: 0.07,
            y: 0.21,
            width: 0.72,
            height: 0.06,
            rotation: 0,
            zIndex: 3,
            opacity: 1,
            hidden: false,
            text: subtitle,
            fontSize: 22,
            fontWeight: 500,
            alignment: "left" as const,
            padding: 0,
          }]
        : slide.elements
    onChange({ ...slide, subtitle: subtitle || undefined, elements: nextElements })
  }

  function addElement(type: "text" | "image") {
    const id = `client-new-${crypto.randomUUID()}`
    const element: PresentationElement = type === "text"
      ? {
          id, type, x: 0.25, y: 0.3, width: 0.5, height: 0.15,
          rotation: 0, zIndex: 5, opacity: 1, hidden: false,
          text: "Yeni metin", fontSize: 30, fontWeight: 500, alignment: "left", padding: 4,
        }
      : {
          id, type, x: 0.25, y: 0.25, width: 0.5, height: 0.5,
          rotation: 0, zIndex: 4, opacity: 1, hidden: false,
          imagePrompt: slide.imagePrompt,
          crop: { objectFit: "cover", zoom: 1, focalX: 0.5, focalY: 0.5 },
          altText: slide.visualBrief || slide.title,
        }
    onChange({ ...slide, elements: [...(slide.elements ?? []), element] })
    onSelectElement(id)
  }

  function duplicateSelected() {
    if (!selectedElement) return
    const duplicate: PresentationElement = {
      ...structuredClone(selectedElement),
      id: `client-new-${crypto.randomUUID()}`,
      x: Math.min(1 - selectedElement.width, selectedElement.x + 0.02),
      y: Math.min(1 - selectedElement.height, selectedElement.y + 0.02),
      zIndex: selectedElement.zIndex + 1,
    }
    onChange({ ...slide, elements: [...(slide.elements ?? []), duplicate] })
    onSelectElement(duplicate.id)
  }

  function deleteSelected() {
    if (!selectedElement) return
    onChange({ ...slide, elements: (slide.elements ?? []).filter((element) => element.id !== selectedElement.id) })
    onSelectElement(null)
  }

  return (
    <div className="presentation-inspector flex-1 space-y-6 p-5">
      <div className="flex items-center gap-2">
        <input
          className="w-full text-2xl font-bold bg-transparent border-b border-line focus:outline-none"
          value={slide.title.replace(/\n/g, " ")}
          onChange={(e) => updateTitle(e.target.value)}
          placeholder="Slide başlığı"
        />

        <button
          onClick={regenerateText}
          disabled={loadingText}
          className="rounded bg-accent px-3 py-2 text-sm text-on-accent disabled:opacity-50"
          title="Başlık + maddeleri AI ile yenile"
        >
          {loadingText ? "AI..." : slide.contentSource === "plan-fallback" ? "İçeriği yeniden üret" : "AI Yenile"}
        </button>
      </div>

      <div className="flex items-center gap-3">
        <div className="text-sm text-ink-2">Layout</div>
        <Select
          aria-label="Layout"
          value={layoutValue}
          options={LAYOUT_OPTIONS}
          onChange={(value) => {
            const next = LAYOUT_OPTIONS.find((option) => option.value === value)?.value
            if (!next) return
            onChange(changeSlideLayout(slide, next))
            onSelectElement(null)
          }}
        />
      </div>

      <label className="block text-sm text-ink-2">
        Alt başlık
        <input
          className="mt-1 w-full rounded border border-line bg-subtle px-3 py-2"
          value={slide.subtitle ?? ""}
          onChange={(event) => updateSubtitle(event.target.value)}
          placeholder="İsteğe bağlı alt başlık"
        />
      </label>

      <label className="block text-sm text-ink-2">
        Slayt arka planı
        <input
          type="color"
          className="mt-1 h-10 w-full rounded border border-line bg-subtle p-1"
          value={slide.background?.color ?? "#ffffff"}
          onChange={(event) => onChange({ ...slide, background: { ...slide.background, color: event.target.value } })}
        />
      </label>

      <BulletEditor bullets={slide.bullets} onChange={updateBullets} />

      <label className="block text-sm text-ink-2">
        Konuşmacı notları
        <textarea
          className="mt-1 min-h-[90px] w-full rounded border border-line bg-subtle px-3 py-2 text-sm"
          maxLength={LIMITS.speakerNotesCharacters}
          value={slide.speakerNotes ?? slide.notes ?? ""}
          onChange={(event) => onChange({ ...slide, speakerNotes: event.target.value, notes: event.target.value })}
        />
      </label>

      {slide.sources?.length ? (
        <section aria-label="Slayt kaynakları" className="space-y-1">
          <div className="text-sm text-ink-2">Kaynaklar</div>
          <ul className="space-y-1">
            {slide.sources.map((source, index) => {
              const location = sourceLocation({ fileName: source.sourceFileName, page: source.sourcePage, slide: source.sourceSlide, heading: source.sourceHeading })
              return (
                <li key={`${source.sourceDocumentId}:${index}`} className="rounded-lg border border-line bg-subtle px-2 py-1 text-xs">
                  <span className="block break-all font-medium text-ink">{source.sourceFileName}</span>
                  {location ? <span className="block text-muted">{location}</span> : null}
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="text-sm text-ink-2">Image prompt</div>

          <button
            onClick={regenerateImagePrompt}
            disabled={loadingPrompt}
            className="rounded bg-accent px-3 py-1 text-xs text-on-accent disabled:opacity-50"
            title="Image prompt'u AI ile yenile (ve görseli sıfırla)"
          >
            {loadingPrompt ? "AI..." : "AI Prompt"}
          </button>

        </div>

        <textarea
          className="w-full min-h-[90px] bg-subtle border border-line rounded px-3 py-2 text-sm"
          value={slide.imagePrompt ?? ""}
          onChange={(e) => onChange({
            ...slide,
            imagePrompt: e.target.value,
            // Typing a prompt never throws away an uploaded or document picture.
            elements: (slide.elements ?? []).map((element) =>
              element.type === "image" && !element.hidden && (!element.imageUrl || imageSourceOf(element) === "generated")
                ? { ...element, imagePrompt: e.target.value, imageUrl: undefined, imageSource: undefined, imageFallback: false }
                : element
            ),
          })}
          placeholder="Görsel için prompt…"
        />
      </div>

      <div className="space-y-3 border-t border-line pt-5">
        <div className="flex flex-wrap gap-2">
          <button className="rounded border border-line-strong px-3 py-2 text-sm" onClick={() => addElement("text")}>+ Metin Kutusu</button>
          <button className="rounded border border-line-strong px-3 py-2 text-sm" onClick={() => slide.imagePrompt.trim() || !onAddPicture ? addElement("image") : onAddPicture()}>+ Görsel</button>
          <button className="rounded border border-line-strong px-3 py-2 text-sm disabled:opacity-40" disabled={!selectedElement} onClick={duplicateSelected}>Elementi Kopyala</button>
          <button className="rounded border border-danger/30 px-3 py-2 text-sm text-danger disabled:opacity-40" disabled={!selectedElement} onClick={deleteSelected}>Elementi Sil</button>
        </div>

        {selectedElement ? (
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-subtle p-4">
            <label className="text-xs text-muted">X
              <input type="number" min="0" max="1" step="0.01" value={selectedElement.x} onChange={(event) => replaceElement({ ...selectedElement, x: Math.min(1 - selectedElement.width, Math.max(0, Number(event.target.value))) })} className="mt-1 w-full rounded border border-line p-2" />
            </label>
            <label className="text-xs text-muted">Y
              <input type="number" min="0" max="1" step="0.01" value={selectedElement.y} onChange={(event) => replaceElement({ ...selectedElement, y: Math.min(1 - selectedElement.height, Math.max(0, Number(event.target.value))) })} className="mt-1 w-full rounded border border-line p-2" />
            </label>
            <label className="text-xs text-muted">Genişlik
              <input type="number" min="0.05" max="1" step="0.01" value={selectedElement.width} onChange={(event) => replaceElement({ ...selectedElement, width: Math.min(1 - selectedElement.x, Math.max(0.05, Number(event.target.value))) })} className="mt-1 w-full rounded border border-line p-2" />
            </label>
            <label className="text-xs text-muted">Yükseklik
              <input type="number" min="0.05" max="1" step="0.01" value={selectedElement.height} onChange={(event) => replaceElement({ ...selectedElement, height: Math.min(1 - selectedElement.y, Math.max(0.05, Number(event.target.value))) })} className="mt-1 w-full rounded border border-line p-2" />
            </label>
            <label className="text-xs text-muted">Katman
              <input type="number" min="0" max="100" value={selectedElement.zIndex} onChange={(event) => replaceElement({ ...selectedElement, zIndex: Number(event.target.value) })} className="mt-1 w-full rounded border border-line p-2" />
            </label>
            <label className="text-xs text-muted">Döndürme
              <input type="number" min="-180" max="180" value={selectedElement.rotation} onChange={(event) => replaceElement({ ...selectedElement, rotation: Number(event.target.value) })} className="mt-1 w-full rounded border border-line p-2" />
            </label>

            {selectedElement.type === "text" || selectedElement.type === "quote" || selectedElement.type === "stat" || selectedElement.type === "list" ? (
              <>
                {selectedElement.type !== "list" ? (
                  <label className="col-span-2 text-xs text-muted">Metin
                    <textarea value={selectedElement.text ?? ""} onChange={(event) => replaceElement({ ...selectedElement, text: event.target.value })} className="mt-1 min-h-20 w-full rounded border border-line p-2" />
                  </label>
                ) : null}
                <div className="col-span-2 text-xs text-muted">Yazı tipi
                  <Select
                    aria-label="Yazı tipi"
                    className="mt-1"
                    value={selectedElement.fontFamily ?? ""}
                    options={[{ value: "", label: "Temadan" }, ...THEME_FONT_KEYS.map((font) => ({ value: THEME_FONTS[font].css, label: THEME_FONTS[font].label }))]}
                    onChange={(value) => replaceElement({ ...selectedElement, fontFamily: value || undefined })}
                  />
                </div>
                <label className="text-xs text-muted">Font boyutu
                  <input type="number" min="12" max="96" value={selectedElement.fontSize ?? 30} onChange={(event) => replaceElement({ ...selectedElement, fontSize: Number(event.target.value), sizeLocked: true })} className="mt-1 w-full rounded border border-line p-2" />
                </label>
                <div className="text-xs text-muted">Ağırlık
                  <Select
                    aria-label="Ağırlık"
                    className="mt-1"
                    value={String(selectedElement.fontWeight ?? 500)}
                    options={[["400", "Normal"], ["500", "Orta"], ["600", "Yarı kalın"], ["700", "Kalın"], ["800", "Çok kalın"]].map(([value, label]) => ({ value, label }))}
                    onChange={(value) => replaceElement({ ...selectedElement, fontWeight: Number(value) })}
                  />
                </div>
                <label className="text-xs text-muted">Renk
                  <input type="color" value={selectedElement.color ?? "#111827"} onChange={(event) => replaceElement({ ...selectedElement, color: event.target.value })} className="mt-1 h-10 w-full rounded border border-line p-1" />
                </label>
                <div className="text-xs text-muted">Hizalama
                  <Select
                    aria-label="Hizalama"
                    className="mt-1"
                    value={selectedElement.alignment ?? "left"}
                    options={[{ value: "left", label: "Sol" }, { value: "center", label: "Orta" }, { value: "right", label: "Sağ" }]}
                    onChange={(value) => replaceElement({ ...selectedElement, alignment: value as PresentationElement["alignment"] })}
                  />
                </div>
                <label className="text-xs text-muted">Satır aralığı
                  <input type="number" min="0.8" max="2" step="0.05" value={selectedElement.lineHeight ?? 1.2} onChange={(event) => replaceElement({ ...selectedElement, lineHeight: Number(event.target.value) })} className="mt-1 w-full rounded border border-line p-2" />
                </label>
              </>
            ) : null}

            {selectedElement.type === "image" ? (
              <>
                <label className="col-span-2 text-xs text-muted">Alt metin
                  <input value={selectedElement.altText ?? ""} onChange={(event) => replaceElement({ ...selectedElement, altText: event.target.value })} className="mt-1 w-full rounded border border-line p-2" />
                </label>
                <div className="text-xs text-muted">Kırpma
                  <Select
                    aria-label="Kırpma"
                    className="mt-1"
                    value={selectedElement.crop?.objectFit ?? "cover"}
                    options={[{ value: "cover", label: "Doldur (cover)" }, { value: "contain", label: "Sığdır (contain)" }]}
                    onChange={(value) => replaceElement({ ...selectedElement, crop: { ...(selectedElement.crop ?? { zoom: 1, focalX: 0.5, focalY: 0.5 }), objectFit: value as "cover" | "contain" } })}
                  />
                </div>
                <label className="text-xs text-muted">Zoom
                  <input type="range" min="1" max="4" step="0.05" value={selectedElement.crop?.zoom ?? 1} onChange={(event) => replaceElement({ ...selectedElement, crop: { ...(selectedElement.crop ?? { objectFit: "cover", focalX: 0.5, focalY: 0.5 }), zoom: Number(event.target.value) } })} className="mt-3 w-full" />
                </label>
                <label className="text-xs text-muted">Odak X
                  <input type="range" min="0" max="1" step="0.01" value={selectedElement.crop?.focalX ?? 0.5} onChange={(event) => replaceElement({ ...selectedElement, crop: { ...(selectedElement.crop ?? { objectFit: "cover", zoom: 1, focalY: 0.5 }), focalX: Number(event.target.value) } })} className="mt-3 w-full" />
                </label>
                <label className="text-xs text-muted">Odak Y
                  <input type="range" min="0" max="1" step="0.01" value={selectedElement.crop?.focalY ?? 0.5} onChange={(event) => replaceElement({ ...selectedElement, crop: { ...(selectedElement.crop ?? { objectFit: "cover", zoom: 1, focalX: 0.5 }), focalY: Number(event.target.value) } })} className="mt-3 w-full" />
                </label>
              </>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted">Canvas üzerinde bir element seçerek konum, boyut ve stilini düzenleyin.</p>
        )}
      </div>
    </div>
  )
}
