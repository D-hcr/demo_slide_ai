"use client"

import { useState } from "react"
import type { PresentationElement, Slide, SlideLayout } from "@/types/slide"
import BulletEditor from "./BulletEditor"
import { canonicalizeSlide } from "@/lib/presentation/canonical"

interface Props {
  slide: Slide
  selectedElementId: string | null
  onSelectElement: (id: string | null) => void
  onChange: (updated: Slide) => void
  onRegenerateText: () => Promise<void>
  onRegenerateImagePrompt: () => Promise<void>
}

const layoutOptions: Array<{ value: SlideLayout; label: string }> = [
  { value: "title-cover", label: "Kapak" },
  { value: "agenda", label: "Genel Bakış" },
  { value: "section-divider", label: "Bölüm Ayırıcı" },
  { value: "text-image", label: "Metin + Görsel" },
  { value: "image-text", label: "Görsel + Metin" },
  { value: "full-image", label: "Tam Görsel" },
  { value: "comparison", label: "Karşılaştırma" },
  { value: "timeline", label: "Zaman Çizelgesi" },
  { value: "process", label: "Süreç" },
  { value: "statistics", label: "İstatistik" },
  { value: "cards-grid", label: "Kartlar" },
  { value: "quote-fact", label: "Alıntı / Bilgi" },
  { value: "summary", label: "Özet" },
  { value: "questions-closing", label: "Soru / Kapanış" },
]

export default function ActiveSlideEditor({
  slide,
  selectedElementId,
  onSelectElement,
  onChange,
  onRegenerateText,
  onRegenerateImagePrompt,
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

  function regenerateImageOnly() {
    if (!slide.imagePrompt?.trim()) return
    onChange({
      ...slide,
      imageUrl: undefined,
      elements: (slide.elements ?? []).map((element) =>
        element.type === "image" ? { ...element, imageUrl: undefined } : element
      ),
    })
  }

  const layoutValue = slide.layout ?? "text-image"
  const canRegenImage = !!slide.imagePrompt?.trim()
  const selectedElement = (slide.elements ?? []).find((element) => element.id === selectedElementId) ?? null

  function replaceElement(updated: PresentationElement) {
    onChange({
      ...slide,
      elements: (slide.elements ?? []).map((element) => element.id === updated.id ? updated : element),
    })
  }

  function updateTitle(title: string) {
    const titleElement = (slide.elements ?? []).find((element) => element.type === "text" && element.text === slide.title)
    onChange({
      ...slide,
      title,
      elements: titleElement
        ? (slide.elements ?? []).map((element) => element.id === titleElement.id ? { ...element, text: title } : element)
        : slide.elements,
    })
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
            fontFamily: "Inter",
            fontSize: 22,
            fontWeight: 500,
            lineHeight: 1.15,
            color: "#475569",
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
          text: "Yeni metin", fontFamily: "Inter", fontSize: 30,
          fontWeight: 500, lineHeight: 1.2, color: "#111827", alignment: "left", padding: 4,
        }
      : {
          id, type, x: 0.25, y: 0.25, width: 0.5, height: 0.5,
          rotation: 0, zIndex: 4, opacity: 1, hidden: false,
          imagePrompt: slide.imagePrompt,
          crop: { objectFit: "cover", zoom: 1, focalX: 0.5, focalY: 0.5 },
          altText: slide.visualBrief || slide.title,
          radius: 20,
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
    <div className="flex-1 p-6 space-y-6">
      <div className="flex items-center gap-2">
        <input
          className="w-full text-2xl font-bold bg-transparent border-b border-zinc-700 focus:outline-none"
          value={slide.title}
          onChange={(e) => updateTitle(e.target.value)}
          placeholder="Slide başlığı"
        />

        <button
          onClick={regenerateText}
          disabled={loadingText}
          className="rounded bg-zinc-800 px-3 py-2 text-sm text-white disabled:opacity-50"
          title="Başlık + maddeleri AI ile yenile"
        >
          {loadingText ? "AI..." : "AI Yenile"}
        </button>
      </div>

      <div className="flex items-center gap-3">
        <div className="text-sm text-zinc-300">Layout</div>
        <select
          className="bg-zinc-900 border border-zinc-700 rounded px-3 py-2 text-sm"
          value={layoutValue}
          onChange={(e) => {
            const next = layoutOptions.find((option) => option.value === e.target.value)?.value
            if (!next) return
            onChange(canonicalizeSlide({ ...slide, layout: next, elements: undefined }))
            onSelectElement(null)
          }}
        >
          {layoutOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>

      <label className="block text-sm text-zinc-300">
        Alt başlık
        <input
          className="mt-1 w-full rounded border border-zinc-700 bg-zinc-900 px-3 py-2"
          value={slide.subtitle ?? ""}
          onChange={(event) => updateSubtitle(event.target.value)}
          placeholder="İsteğe bağlı alt başlık"
        />
      </label>

      <label className="block text-sm text-zinc-300">
        Slayt arka planı
        <input
          type="color"
          className="mt-1 h-10 w-full rounded border border-zinc-700 bg-zinc-900 p-1"
          value={slide.background?.color ?? "#ffffff"}
          onChange={(event) => onChange({ ...slide, background: { ...slide.background, color: event.target.value } })}
        />
      </label>

      <BulletEditor bullets={slide.bullets} onChange={updateBullets} />

      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="text-sm text-zinc-300">Image prompt</div>

          <button
            onClick={regenerateImagePrompt}
            disabled={loadingPrompt}
            className="rounded bg-zinc-800 px-3 py-1 text-xs text-white disabled:opacity-50"
            title="Image prompt'u AI ile yenile (ve görseli sıfırla)"
          >
            {loadingPrompt ? "AI..." : "AI Prompt"}
          </button>

          <button
            onClick={regenerateImageOnly}
            disabled={!canRegenImage}
            className="rounded bg-zinc-800 px-3 py-1 text-xs text-white disabled:opacity-40"
            title="Aynı prompt ile görseli yeniden üret"
          >
            Görseli Yenile
          </button>
        </div>

        <textarea
          className="w-full min-h-[90px] bg-zinc-900 border border-zinc-700 rounded px-3 py-2 text-sm"
          value={slide.imagePrompt ?? ""}
          onChange={(e) => onChange({
            ...slide,
            imagePrompt: e.target.value,
            elements: (slide.elements ?? []).map((element) =>
              element.type === "image" ? { ...element, imagePrompt: e.target.value, imageUrl: undefined } : element
            ),
          })}
          placeholder="Görsel için prompt…"
        />
      </div>

      <div className="space-y-3 border-t border-zinc-700 pt-5">
        <div className="flex flex-wrap gap-2">
          <button className="rounded bg-zinc-800 px-3 py-2 text-sm" onClick={() => addElement("text")}>+ Metin Kutusu</button>
          <button className="rounded bg-zinc-800 px-3 py-2 text-sm" onClick={() => addElement("image")}>+ Görsel</button>
          <button className="rounded bg-zinc-800 px-3 py-2 text-sm disabled:opacity-40" disabled={!selectedElement} onClick={duplicateSelected}>Elementi Kopyala</button>
          <button className="rounded bg-red-950 px-3 py-2 text-sm disabled:opacity-40" disabled={!selectedElement} onClick={deleteSelected}>Elementi Sil</button>
        </div>

        {selectedElement ? (
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-zinc-700 bg-zinc-900 p-4">
            <label className="text-xs text-zinc-400">X
              <input type="number" min="0" max="1" step="0.01" value={selectedElement.x} onChange={(event) => replaceElement({ ...selectedElement, x: Math.min(1 - selectedElement.width, Math.max(0, Number(event.target.value))) })} className="mt-1 w-full rounded bg-zinc-800 p-2" />
            </label>
            <label className="text-xs text-zinc-400">Y
              <input type="number" min="0" max="1" step="0.01" value={selectedElement.y} onChange={(event) => replaceElement({ ...selectedElement, y: Math.min(1 - selectedElement.height, Math.max(0, Number(event.target.value))) })} className="mt-1 w-full rounded bg-zinc-800 p-2" />
            </label>
            <label className="text-xs text-zinc-400">Genişlik
              <input type="number" min="0.05" max="1" step="0.01" value={selectedElement.width} onChange={(event) => replaceElement({ ...selectedElement, width: Math.min(1 - selectedElement.x, Math.max(0.05, Number(event.target.value))) })} className="mt-1 w-full rounded bg-zinc-800 p-2" />
            </label>
            <label className="text-xs text-zinc-400">Yükseklik
              <input type="number" min="0.05" max="1" step="0.01" value={selectedElement.height} onChange={(event) => replaceElement({ ...selectedElement, height: Math.min(1 - selectedElement.y, Math.max(0.05, Number(event.target.value))) })} className="mt-1 w-full rounded bg-zinc-800 p-2" />
            </label>
            <label className="text-xs text-zinc-400">Katman
              <input type="number" min="0" max="100" value={selectedElement.zIndex} onChange={(event) => replaceElement({ ...selectedElement, zIndex: Number(event.target.value) })} className="mt-1 w-full rounded bg-zinc-800 p-2" />
            </label>
            <label className="text-xs text-zinc-400">Döndürme
              <input type="number" min="-180" max="180" value={selectedElement.rotation} onChange={(event) => replaceElement({ ...selectedElement, rotation: Number(event.target.value) })} className="mt-1 w-full rounded bg-zinc-800 p-2" />
            </label>

            {selectedElement.type === "text" || selectedElement.type === "quote" || selectedElement.type === "stat" ? (
              <>
                <label className="col-span-2 text-xs text-zinc-400">Metin
                  <textarea value={selectedElement.text ?? ""} onChange={(event) => replaceElement({ ...selectedElement, text: event.target.value })} className="mt-1 min-h-20 w-full rounded bg-zinc-800 p-2" />
                </label>
                <label className="text-xs text-zinc-400">Font boyutu
                  <input type="number" min="12" max="96" value={selectedElement.fontSize ?? 30} onChange={(event) => replaceElement({ ...selectedElement, fontSize: Number(event.target.value) })} className="mt-1 w-full rounded bg-zinc-800 p-2" />
                </label>
                <label className="text-xs text-zinc-400">Ağırlık
                  <select value={selectedElement.fontWeight ?? 500} onChange={(event) => replaceElement({ ...selectedElement, fontWeight: Number(event.target.value) })} className="mt-1 w-full rounded bg-zinc-800 p-2"><option value="400">Normal</option><option value="600">Yarı Kalın</option><option value="800">Kalın</option></select>
                </label>
                <label className="text-xs text-zinc-400">Renk
                  <input type="color" value={selectedElement.color ?? "#111827"} onChange={(event) => replaceElement({ ...selectedElement, color: event.target.value })} className="mt-1 h-10 w-full rounded bg-zinc-800 p-1" />
                </label>
                <label className="text-xs text-zinc-400">Hizalama
                  <select value={selectedElement.alignment ?? "left"} onChange={(event) => replaceElement({ ...selectedElement, alignment: event.target.value as PresentationElement["alignment"] })} className="mt-1 w-full rounded bg-zinc-800 p-2"><option value="left">Sol</option><option value="center">Orta</option><option value="right">Sağ</option></select>
                </label>
                <label className="text-xs text-zinc-400">Satır aralığı
                  <input type="number" min="0.8" max="2" step="0.05" value={selectedElement.lineHeight ?? 1.2} onChange={(event) => replaceElement({ ...selectedElement, lineHeight: Number(event.target.value) })} className="mt-1 w-full rounded bg-zinc-800 p-2" />
                </label>
              </>
            ) : null}

            {selectedElement.type === "image" ? (
              <>
                <label className="col-span-2 text-xs text-zinc-400">Görsel URL
                  <input value={selectedElement.imageUrl ?? ""} onChange={(event) => replaceElement({ ...selectedElement, imageUrl: event.target.value || undefined })} className="mt-1 w-full rounded bg-zinc-800 p-2" />
                </label>
                <label className="col-span-2 text-xs text-zinc-400">Alt metin
                  <input value={selectedElement.altText ?? ""} onChange={(event) => replaceElement({ ...selectedElement, altText: event.target.value })} className="mt-1 w-full rounded bg-zinc-800 p-2" />
                </label>
                <label className="text-xs text-zinc-400">Fit
                  <select value={selectedElement.crop?.objectFit ?? "cover"} onChange={(event) => replaceElement({ ...selectedElement, crop: { ...(selectedElement.crop ?? { zoom: 1, focalX: 0.5, focalY: 0.5 }), objectFit: event.target.value as "cover" | "contain" } })} className="mt-1 w-full rounded bg-zinc-800 p-2"><option value="cover">Cover</option><option value="contain">Contain</option></select>
                </label>
                <label className="text-xs text-zinc-400">Zoom
                  <input type="range" min="1" max="4" step="0.05" value={selectedElement.crop?.zoom ?? 1} onChange={(event) => replaceElement({ ...selectedElement, crop: { ...(selectedElement.crop ?? { objectFit: "cover", focalX: 0.5, focalY: 0.5 }), zoom: Number(event.target.value) } })} className="mt-3 w-full" />
                </label>
                <label className="text-xs text-zinc-400">Odak X
                  <input type="range" min="0" max="1" step="0.01" value={selectedElement.crop?.focalX ?? 0.5} onChange={(event) => replaceElement({ ...selectedElement, crop: { ...(selectedElement.crop ?? { objectFit: "cover", zoom: 1, focalY: 0.5 }), focalX: Number(event.target.value) } })} className="mt-3 w-full" />
                </label>
                <label className="text-xs text-zinc-400">Odak Y
                  <input type="range" min="0" max="1" step="0.01" value={selectedElement.crop?.focalY ?? 0.5} onChange={(event) => replaceElement({ ...selectedElement, crop: { ...(selectedElement.crop ?? { objectFit: "cover", zoom: 1, focalX: 0.5 }), focalY: Number(event.target.value) } })} className="mt-3 w-full" />
                </label>
              </>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-zinc-500">Canvas üzerinde bir element seçerek konum, boyut ve stilini düzenleyin.</p>
        )}
      </div>
    </div>
  )
}
