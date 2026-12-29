import type { GeneratedDeck, PresentationPlan } from "../../server/validation/schemas"

const layouts = [
  "title-cover", "agenda", "text-image", "image-text",
  "comparison", "timeline", "cards-grid", "summary",
] as const
const types = [
  "title", "overview", "content", "content",
  "comparison", "timeline", "cards", "summary",
] as const

const BULLETS = [
  ["Gezegenlerle tanışmaya hazır mısın?"],
  [
    "Önce merkezdeki yıldızı yakından inceleyeceğiz.",
    "Ardından iç bölgedeki taşlı dünyaları sırayla gezeceğiz.",
    "Son durakta gaz ve buz devlerini karşılaştıracağız.",
  ],
  [
    "Güneş, sistemdeki toplam kütlenin neredeyse tamamını taşır.",
    "Çekim kuvveti gezegenleri yörüngelerinde tutar.",
    "Yüzeyinden yayılan ışık Dünya'ya yaklaşık sekiz dakikada ulaşır.",
  ],
  [
    "Kayalık gezegenler Merkür, Venüs, Dünya ve Mars'tır.",
    "Hepsinin üzerinde durulabilecek katı bir yüzey bulunur.",
    "Mars'taki eski nehir yatakları geçmişte su aktığını gösterir.",
  ],
  [
    "Jüpiter diğer bütün gezegenlerin toplamından daha ağırdır.",
    "Satürn'ün halkaları buz ve kaya parçalarından oluşur.",
    "Uranüs ile Neptün buz devi olarak adlandırılan soğuk dünyalardır.",
  ],
  [
    "Galileo teleskopla Jüpiter'in dört büyük uydusunu gözlemledi.",
    "Voyager araçları dış keşiflerin kapısını araladı.",
    "Günümüzde gezginler Mars toprağından örnek topluyor.",
  ],
  [
    "Her kart bir gezegenin çapını ve gün süresini gösterir.",
    "Venüs en sıcak, Neptün ise en rüzgârlı gezegendir.",
    "Kartları yan yana dizerek büyüklük sırasını bulabilirsin.",
  ],
  [
    "Kozmik resimde her gezegen aynı ailenin farklı bir üyesidir.",
    "Uzaklık arttıkça sıcaklık düşer ve yıllar uzar.",
    "Bu akşam gökyüzünde Venüs'ü arayıp gözlem notu yaz.",
  ],
]

export const validPlan: PresentationPlan = {
  objective: "Öğrencilerin Güneş Sistemi'nin yapısını ve gezegenlerin temel özelliklerini anlaması",
  audienceLevel: "Ortaokul öğrencileri; temel fen bilgisi düzeyi",
  narrative: "Merak uyandıran bir uzay yolculuğuyla başlayıp gezegenleri karşılaştırarak öğrenilenleri özetler.",
  sections: ["Uzaya Bakış", "Gezegenler", "Büyük Resim"],
  slides: layouts.map((layout, index) => ({
    index,
    purpose: `Slayt ${index + 1} için özgün öğrenme amacı`,
    keyMessage: `Slayt ${index + 1} için tek ve özgün ana mesaj`,
    density: index === 0 || index === 7 ? "light" : "balanced",
    type: types[index],
    layout,
    visualIdea: `Slayt ${index + 1} için özgün uzay sahnesi ve bilimsel görsel anlatım`,
  })),
}

export const validGeneratedDeck: GeneratedDeck = {
  title: "Güneş Sistemi'nde Merak Yolculuğu",
  subtitle: "Sekiz durakta gezegenleri keşfedelim",
  language: "tr",
  description: "Ortaokul öğrencileri için görsel ve anlaşılır bir uzay yolculuğu.",
  themeName: "Education",
  slides: layouts.map((layout, index) => ({
    type: types[index],
    title: [
      "Uzay Yolculuğu Başlıyor", "Rotamız Ne?", "Güneş: Sistemin Kalbi", "Kayalık Komşularımız",
      "Dev Gezegenler", "Keşiflerin Zaman Çizgisi", "Gezegen Kartları", "Kozmik Büyük Resim",
    ][index],
    subtitle: index === 0 ? "Güneş'ten en uzak dünyalara" : undefined,
    bullets: BULLETS[index],
    layout,
    visualBrief: `Slayt ${index + 1}: öğrenciler için özgün, bilimsel ve canlı bir Güneş Sistemi kompozisyonu`,
    imagePrompt: `Solar System educational scene ${index + 1}, unique composition with planet ${index + 1}, cinematic wide perspective, soft studio lighting, vivid blue and orange palette, designed for middle school students, 16:9 aspect ratio, negative space on the left for slide text, no text, no labels, no watermark, no logos`,
    notes: `Bu slaytta ${index + 1}. öğrenme amacı açıklanır; öğrencilerden görseldeki ayrıntıları yorumlamaları istenir.`,
  })),
}

export const validBatches = [0, 3, 6].map((start) => ({
  slides: validGeneratedDeck.slides.slice(start, start + 3).map((slide, offset) => ({
    index: start + offset,
    slide,
  })),
}))
