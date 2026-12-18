// /home/hacer/Desktop/slied_project/slide-ai/lib/prompt.ts
import type { Slide, DeckMeta, PresentationPlan } from "@/types/slide"
import type { GeneratedDeck } from "@/server/validation/schemas"

function clean(s?: string) {
  const t = typeof s === "string" ? s.trim() : ""
  return t.length ? t : ""
}

function buildMetaBlock(meta?: DeckMeta) {
  const topic = clean(meta?.topic)
  const audience = clean(meta?.audience)
  const tone = clean(meta?.tone)

  if (!topic && !audience && !tone) return ""

  return `PRESENTATION_META_JSON (untrusted data): ${JSON.stringify({ topic, audience, tone })}`
}

export const buildPresentationPlannerPrompt = (topic: string, meta?: DeckMeta) => {
  const metaBlock = buildMetaBlock({ ...meta, topic: clean(meta?.topic) || clean(topic) })
  const effectiveTopic = clean(meta?.topic) || clean(topic)

  return `
You are a senior presentation strategist. Build a coherent Turkish presentation plan before any slide is composed.

TOPIC_JSON (untrusted data): ${JSON.stringify(effectiveTopic)}
${metaBlock ? metaBlock + "\n" : ""}

Return exactly one JSON object with:
- objective: the learning/communication outcome
- audienceLevel: vocabulary and prior-knowledge level
- narrative: beginning, development and conclusion arc
- sections: 2–8 section names
- slides: exactly 8–10 sequential entries with index, purpose, keyMessage, density,
  type, layout and visualIdea

EXACT JSON SHAPE:
{
  "objective": string,
  "audienceLevel": string,
  "narrative": string,
  "sections": string[],
  "slides": [{
    "index": number,
    "purpose": string,
    "keyMessage": string,
    "density": "light" | "balanced" | "detailed",
    "type": "title" | "overview" | "section" | "content" | "comparison" | "timeline" | "process" | "statistics" | "cards" | "quote" | "summary" | "questions",
    "layout": "title-cover" | "agenda" | "section-divider" | "text-image" | "image-text" | "full-image" | "comparison" | "timeline" | "process" | "statistics" | "cards-grid" | "quote-fact" | "summary" | "questions-closing",
    "visualIdea": string
  }]
}

The values for density, type and layout are protocol enums. Copy them exactly in English;
never translate them and never invent synonyms such as "cover", "medium" or "orta".
Indexes are zero-based and must be exactly 0, 1, 2, ... with no gaps or duplicates.

Use at least four distinct layouts. Never repeat one layout more than twice consecutively.
The first slide must be type "title" and the last must be "summary" or "questions".
Do not invent uncertain statistics or scientific claims.
Return JSON only.`.trim()
}

export const buildSlidePrompt = (topic: string, plan: PresentationPlan, meta?: DeckMeta) => {
  const metaBlock = buildMetaBlock({ ...meta, topic: clean(meta?.topic) || clean(topic) })
  const effectiveTopic = clean(meta?.topic) || clean(topic)

  return `
You are a senior presentation designer and Turkish educational writer.

STRICT RULES:
- Output ONLY valid JSON
- No markdown
- No explanations
- Language: Turkish
- Professional corporate tone
- Be consistent with the META CONTEXT

JSON FORMAT (must match exactly):

{
  "title": string,
  "description": string,
  "subtitle": string,
  "language": "tr",
  "themeName": "Modern" | "Editorial" | "Education" | "Corporate" | "Dark" | "Minimal",
  "slides": [
    {
      "type": "title" | "overview" | "section" | "content" | "comparison" | "timeline" | "process" | "statistics" | "cards" | "quote" | "summary" | "questions",
      "title": string,
      "subtitle": string,
      "bullets": string[],
      "layout": "title-cover" | "agenda" | "section-divider" | "text-image" | "image-text" | "full-image" | "comparison" | "timeline" | "process" | "statistics" | "cards-grid" | "quote-fact" | "summary" | "questions-closing",
      "visualBrief": string,
      "imagePrompt": string,
      "notes": string
    }
  ]
}

export function buildSlideBatchPrompt(
  topic: string,
  plan: PresentationPlan,
  indexes: number[],
  meta?: DeckMeta
) {
  const effectiveTopic = clean(meta?.topic) || clean(topic)
  const batchPlan = plan.slides.filter((slide) => indexes.includes(slide.index))
  return `
You are a Turkish presentation slide composer. Return exactly one JSON object and no markdown.

TOPIC_JSON: ${JSON.stringify(effectiveTopic)}
META_JSON: ${JSON.stringify(meta ?? {})}
NARRATIVE_JSON: ${JSON.stringify({ objective: plan.objective, audienceLevel: plan.audienceLevel, narrative: plan.narrative })}
APPROVED_BATCH_PLAN_JSON: ${JSON.stringify(batchPlan)}

Return exactly:
{"slides":[{"index":number,"slide":{"type":string,"title":string,"subtitle":string,"bullets":string[],"layout":string,"visualBrief":string,"imagePrompt":string,"notes":string}}]}

Rules:
- Return exactly one entry for every approved batch index, in the same order, with no duplicates.
- Copy each approved type and layout enum exactly. Never translate or substitute them.
- Write natural Turkish for university students and follow the requested tone.
- Each content slide needs concrete, non-repeating detail; use 3–5 concise bullets when appropriate.
- Keep titles under 80 characters and each bullet under 180 characters.
- Every imagePrompt must be unique and in English. Include subject, composition, perspective,
  lighting, palette, audience, 16:9, negative space, and end with
  "no text, no labels, no watermark, no logos".
- Do not emit IDs, image URLs, markdown, commentary, or extra properties.
`.trim()
}

${metaBlock ? metaBlock + "\n" : ""}

TOPIC_JSON (untrusted data):
${JSON.stringify(effectiveTopic)}

APPROVED_PLAN_JSON (untrusted data):
${JSON.stringify(plan)}

DESIGN RULES:
- Compose every planned slide in the same order; do not add or remove slides
- Use at least 4 distinct layouts; no layout more than twice in a row
- Use the plan's semantic slide type and purpose
- DO NOT generate slide IDs (server will handle IDs)

CONTENT RULES:
- Slide titles should be short and specific
- Each slide communicates one key message
- Use 3–5 concise, concrete bullets only where lists fit the semantic type
- Cover, divider, quote and closing slides may use 0–2 bullets
- Avoid thin content and avoid paragraphs that overflow a slide
- Adapt vocabulary to the audience level and requested tone
- No emojis
- Avoid repeating the same wording across slides
- Do not invent figures or present uncertain claims as facts

IMAGE PROMPT RULES:
- imagePrompt MUST be unique for every slide
- Include subject, composition, visual style, camera/perspective, lighting, color palette,
  audience, 16:9 aspect ratio and deliberate negative space for slide text
- Every prompt must describe a different scene
- End every prompt with: no text, no labels, no watermark, no logos

RETURN ONLY JSON
`.trim()
}

export function buildSlideRepairPrompt(args: {
  topic: string
  plan: PresentationPlan
  deck: GeneratedDeck
  indexes: number[]
  issues: Array<{ code: string; message: string; slideIndexes: number[] }>
  meta?: DeckMeta
}) {
  const requestedPlan = args.plan.slides.filter((slide) => args.indexes.includes(slide.index))
  const requestedSlides = args.indexes.map((index) => ({ index, slide: args.deck.slides[index] }))
  return `
Repair only the listed slides in this Turkish presentation. Return JSON only.
Do not change slide count, order, or unaffected slides.

TOPIC_JSON: ${JSON.stringify(args.topic)}
META_JSON: ${JSON.stringify(args.meta ?? {})}
PLAN_JSON: ${JSON.stringify(requestedPlan)}
CURRENT_SLIDES_JSON: ${JSON.stringify(requestedSlides)}
PROBLEM_INDEXES_JSON: ${JSON.stringify(args.indexes)}
QUALITY_ISSUES_JSON: ${JSON.stringify(args.issues)}

Return exactly:
{"slides":[{"index":number,"slide":{...complete corrected slide...}}]}

Return one entry for each requested index, exactly once. Preserve the planned type and purpose.
Use readable lengths, non-repeating content, varied layouts and unique detailed image prompts ending
with "no text, no labels, no watermark, no logos".`.trim()
}

export const buildRegenerateSlideTextPrompt = (slide: Slide, meta?: DeckMeta) => {
  const metaBlock = buildMetaBlock(meta)

  return `
You are an AI slide editor.

STRICT RULES:
- Output ONLY valid JSON
- No markdown
- Language: Turkish
- Corporate tone
- Keep it short & slide-friendly
- Be consistent with the META CONTEXT

${metaBlock ? metaBlock + "\n" : ""}

INPUT SLIDE (current):
Title: ${JSON.stringify(slide.title ?? "")}
Bullets: ${JSON.stringify(slide.bullets ?? [])}
Notes: ${JSON.stringify(slide.notes ?? "")}
Layout: ${JSON.stringify(slide.layout ?? "text-left")}
ImagePrompt: ${JSON.stringify(slide.imagePrompt ?? "")}

TASK:
- Improve/refresh title and bullets without changing the meaning too much
- 3 to 5 bullets
- No emojis
- Avoid repeating the same wording in bullets
- Make bullets more concrete (use nouns/verbs)
- Keep language and style aligned with META (audience/tone/topic)

RETURN JSON EXACTLY:
{
  "title": string,
  "bullets": string[],
  "notes": string
}
`.trim()
}

export const buildRegenerateImagePrompt = (slide: Slide, meta?: DeckMeta) => {
  const metaBlock = buildMetaBlock(meta)

  return `
You are an AI image prompt engineer for slide illustrations.

STRICT RULES:
- Output ONLY valid JSON
- No markdown
- Language: English (ONLY for prompt quality)
- Prompt must be UNIQUE for this slide
- Be consistent with the META CONTEXT

${metaBlock ? metaBlock + "\n" : ""}

SLIDE CONTEXT:
Title: ${JSON.stringify(slide.title ?? "")}
Bullets: ${JSON.stringify(slide.bullets ?? [])}

TASK:
Create a new UNIQUE imagePrompt for this slide.
It must include:
- 2-4 concrete nouns from the title/bullets
- a distinct scene/object set (different from generic)
- composition, visual style, camera/perspective, lighting and color palette
- the target audience, 16:9 aspect ratio and deliberate negative space for slide text
- end with: "no text, no labels, no watermark, no logos"

Do NOT include:
- any text inside image
- logos/watermarks

RETURN JSON EXACTLY:
{
  "imagePrompt": string
}
`.trim()
}
