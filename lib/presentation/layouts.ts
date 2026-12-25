import type { SlideLayout } from "@/types/slide"

export const LAYOUT_OPTIONS: Array<{ value: SlideLayout; label: string }> = [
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
