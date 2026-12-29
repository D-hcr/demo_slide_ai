import { slideLayoutSchema, slideTypeSchema } from "@/server/validation/schemas"

type JsonSchema = Record<string, unknown>

const string = { type: "string" }
const integer = { type: "integer" }
const strings = { type: "array", items: string }
const slideType = { type: "string", enum: slideTypeSchema.options }
const layout = { type: "string", enum: slideLayoutSchema.options }

function object(properties: Record<string, JsonSchema>) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false }
}

export const plannerFormat = object({
  objective: string,
  audienceLevel: string,
  narrative: string,
  sections: strings,
  slides: {
    type: "array",
    items: object({
      index: integer, purpose: string, keyMessage: string,
      density: { type: "string", enum: ["light", "balanced", "detailed"] },
      type: slideType, layout, visualIdea: string, points: strings,
    }),
  },
})

export const composerFormat = object({
  slides: {
    type: "array",
    items: object({
      index: integer,
      slide: object({
        type: slideType, layout, title: string, subtitle: string,
        bullets: strings, visualBrief: string, imagePrompt: string, notes: string,
      }),
    }),
  },
})

export const addedSlidesFormat = object({
  slides: { type: "array", items: object({ title: string, bullets: strings, imagePrompt: string }) },
})
