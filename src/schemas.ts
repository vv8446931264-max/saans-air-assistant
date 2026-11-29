/** Every byte from the client (and from the AI model) is validated here. Strict objects reject unknown keys. */
import { z } from "zod";
import { COMMUTE_MODES } from "./impact.ts";

export const LANGUAGES = {
  en: "English",
  hi: "Hindi",
  bn: "Bengali",
  mr: "Marathi",
  ta: "Tamil",
  te: "Telugu",
  es: "Spanish",
} as const;
export type Language = keyof typeof LANGUAGES;

const lat = z.number().min(-90).max(90);
const lon = z.number().min(-180).max(180);
const language = z.enum(Object.keys(LANGUAGES) as [Language, ...Language[]]);

export const coordsQuery = z.strictObject({ lat: z.coerce.number().pipe(lat), lon: z.coerce.number().pipe(lon) });
export const geocodeQuery = z.strictObject({ q: z.string().trim().min(2).max(80) });

export const profileSchema = z.strictObject({
  household: z.strictObject({
    children: z.boolean(),
    elderly: z.boolean(),
    respiratory: z.boolean(),
    pregnant: z.boolean(),
  }),
  commute: z.strictObject({
    mode: z.enum(COMMUTE_MODES),
    km: z.number().min(0).max(200),
    daysPerWeek: z.number().int().min(0).max(7),
  }),
  home: z.strictObject({
    roomM2: z.number().min(4).max(100),
    purifierCadr: z.number().min(0).max(1000),
    cooking: z.enum(["lpg", "png", "electric", "biomass"]),
    heating: z.enum(["none", "electric", "gas", "coal_wood", "kerosene"]),
  }),
  activities: z
    .array(z.enum(["morning_walk", "school_run", "outdoor_sports", "evening_market", "cycling"]))
    .max(5)
    .transform((list) => [...new Set(list)]),
});
export type Profile = z.infer<typeof profileSchema>;

export const planRequest = z.strictObject({ lat, lon, language, profile: profileSchema });
export const askRequest = z.strictObject({
  lat,
  lon,
  language,
  question: z.string().trim().min(3).max(500),
  profile: profileSchema.optional(),
});

/** Shape the model must return (Bedrock tool input or Gemini JSON mode); also sent as the JSON Schema for constrained output. */
const text = (max: number) => z.string().trim().min(1).max(max);
export const aiPlanSchema = z.object({
  headline: text(200),
  summary: text(1200),
  routine: z
    .array(z.object({ time: text(20), action: text(300), why: text(400) }))
    .min(1)
    .max(10),
  indoorHacks: z
    .array(z.object({ title: text(120), how: text(400), impact: text(300) }))
    .min(1)
    .max(8),
  alternatives: z
    .array(z.object({ swap: text(160), impact: text(400) }))
    .min(1)
    .max(6),
  alerts: z.array(text(300)).max(6),
});
export type AiPlan = z.infer<typeof aiPlanSchema>;

const { $schema: _ignored, ...planJsonSchema } = z.toJSONSchema(aiPlanSchema);
export { planJsonSchema };
