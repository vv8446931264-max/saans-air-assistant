/** Typed runtime configuration, validated once at startup so a bad value fails fast, not mid-request. */
import { z } from "zod";

/** Blank values (e.g. `GEMINI_API_KEY=` copied from .env.example) count as unset. */
const optional = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined);

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
  GEMINI_API_KEY: optional,
  GEMINI_MODEL: z.string().min(1).default("gemini-3.5-flash-lite"),
  VERTEX_PROJECT: optional,
  VERTEX_LOCATION: z.string().min(1).default("global"),
  BEDROCK_MODEL_ID: optional,
});

export type Config = z.infer<typeof schema>;

export const config: Config = schema.parse(process.env);
