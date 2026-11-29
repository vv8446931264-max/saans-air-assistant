/**
 * Minimal Gemini REST client (no SDK). Two backends, same request body:
 *  - Vertex AI when VERTEX_PROJECT is set: OAuth token from the Cloud Run metadata server (no key anywhere).
 *  - Google AI Studio otherwise: GEMINI_API_KEY sent in a header, never in the URL.
 */
import { z } from "zod";
import { config } from "../config.ts";
import {
  DEFAULT_TEMPERATURE,
  LlmError,
  MAX_OUTPUT_TOKENS,
  MODEL_TIMEOUT_MS,
  type Prompt,
  type StructuredPrompt,
} from "./types.ts";

const { GEMINI_MODEL: MODEL, GEMINI_API_KEY, VERTEX_PROJECT, VERTEX_LOCATION } = config;
const RETRIES = 2;
const TRANSIENT = new Set([429, 500, 502, 503, 504]);

export const enabled = Boolean(VERTEX_PROJECT || GEMINI_API_KEY);

/** The metadata server's token response; other fields are ignored. */
const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number() });

let token: { value: string; expires: number } | null = null;

/** Fetches (and caches until shortly before expiry) an OAuth token for the Cloud Run service account. */
async function vertexToken(): Promise<string> {
  if (token && token.expires > Date.now()) return token.value;
  const res = await fetch(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(3_000) },
  );
  if (!res.ok) throw new LlmError(`Metadata token request failed (${res.status})`);
  const parsed = tokenSchema.safeParse(await res.json());
  if (!parsed.success) throw new LlmError("Metadata token response had an unexpected shape");
  const { access_token, expires_in } = parsed.data;
  token = { value: access_token, expires: Date.now() + (expires_in - 60) * 1000 };
  return access_token;
}

type Method = "generateContent" | "streamGenerateContent";

/** Resolves the URL and auth header for the configured backend (Vertex AI or AI Studio). */
async function endpoint(method: Method): Promise<{ url: string; headers: Record<string, string> }> {
  const query = method === "streamGenerateContent" ? "?alt=sse" : "";
  if (VERTEX_PROJECT) {
    const host =
      VERTEX_LOCATION === "global" ? "aiplatform.googleapis.com" : `${VERTEX_LOCATION}-aiplatform.googleapis.com`;
    return {
      url: `https://${host}/v1/projects/${VERTEX_PROJECT}/locations/${VERTEX_LOCATION}/publishers/google/models/${MODEL}:${method}${query}`,
      headers: { authorization: `Bearer ${await vertexToken()}` },
    };
  }
  if (!GEMINI_API_KEY) throw new LlmError("No Gemini backend configured (set VERTEX_PROJECT or GEMINI_API_KEY)");
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:${method}${query}`,
    headers: { "x-goog-api-key": GEMINI_API_KEY },
  };
}

/** Serialises a prompt into a Gemini request body; a JSON Schema switches on constrained JSON output. */
const body = ({ system, user, jsonSchema, temperature = DEFAULT_TEMPERATURE }: Prompt): string =>
  JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig: {
      temperature,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      ...(jsonSchema && { responseMimeType: "application/json", responseJsonSchema: jsonSchema }),
    },
  });

/** POSTs with exponential backoff on transient statuses (429/5xx); other failures throw immediately. */
async function post(method: Method, prompt: Prompt): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const { url, headers } = await endpoint(method);
    const res = await fetch(url, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: body(prompt),
      signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    });
    if (res.ok) return res;
    await res.body?.cancel();
    if (!TRANSIENT.has(res.status) || attempt >= RETRIES) throw new LlmError(`Gemini responded ${res.status}`);
    await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
  }
}

/** One generateContent response or SSE event; unknown fields (usage metadata etc.) are ignored. */
const chunkSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })).optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});
type GeminiChunk = z.infer<typeof chunkSchema>;

/** Validates untrusted provider JSON as a chunk. @throws {LlmError} On a shape mismatch. */
function parseChunk(raw: unknown): GeminiChunk {
  const parsed = chunkSchema.safeParse(raw);
  if (!parsed.success) throw new LlmError("Gemini returned an unexpected response shape");
  return parsed.data;
}

/** Joins the visible text parts of a response chunk, skipping internal "thought" parts. */
const textOf = (chunk: GeminiChunk): string =>
  chunk.candidates?.[0]?.content?.parts
    ?.filter((part) => !part.thought)
    .map((part) => part.text ?? "")
    .join("") ?? "";

/** One-shot generation constrained to `jsonSchema`; returns the parsed (still unvalidated) JSON. */
export async function generateJson(prompt: StructuredPrompt): Promise<unknown> {
  const res = await post("generateContent", prompt);
  const text = textOf(parseChunk(await res.json()));
  try {
    return JSON.parse(text);
  } catch {
    throw new LlmError("Gemini returned malformed JSON");
  }
}

/** Streams plain text deltas from Gemini's server-sent events. */
export async function* streamText(prompt: Prompt): AsyncGenerator<string> {
  const res = await post("streamGenerateContent", prompt);
  if (!res.body) throw new LlmError("Gemini returned an empty stream");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (let done = false; !done;) {
    const read = await reader.read();
    done = read.done;
    buffer += read.value ?? "";
    const lines = buffer.split("\n");
    buffer = done ? "" : (lines.pop() ?? ""); // keep a partial line for the next chunk; flush everything at the end
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const text = textOf(parseChunk(JSON.parse(line.slice(5))));
      if (text) yield text;
    }
  }
}
