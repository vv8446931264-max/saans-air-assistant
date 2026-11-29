/**
 * Minimal Gemini REST client (no SDK). Two backends, same request body:
 *  - Vertex AI when VERTEX_PROJECT is set: OAuth token from the Cloud Run metadata server (no key anywhere).
 *  - Google AI Studio otherwise: GEMINI_API_KEY sent in a header, never in the URL.
 */
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";
export const enabled = Boolean(process.env.VERTEX_PROJECT || process.env.GEMINI_API_KEY);
const VERTEX_PROJECT = process.env.VERTEX_PROJECT;
const VERTEX_LOCATION = process.env.VERTEX_LOCATION ?? "global";
const TIMEOUT_MS = 25_000;
const RETRIES = 2;
const TRANSIENT = new Set([429, 500, 502, 503, 504]);

export class LlmError extends Error {}

let token: { value: string; expires: number } | null = null;

async function vertexToken(): Promise<string> {
  if (token && token.expires > Date.now()) return token.value;
  const res = await fetch(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(3_000) },
  );
  if (!res.ok) throw new LlmError(`Metadata token request failed (${res.status})`);
  const { access_token, expires_in } = (await res.json()) as { access_token: string; expires_in: number };
  token = { value: access_token, expires: Date.now() + (expires_in - 60) * 1000 };
  return access_token;
}

async function endpoint(method: "generateContent" | "streamGenerateContent"): Promise<{ url: string; headers: Record<string, string> }> {
  const query = method === "streamGenerateContent" ? "?alt=sse" : "";
  if (VERTEX_PROJECT) {
    const host = VERTEX_LOCATION === "global" ? "aiplatform.googleapis.com" : `${VERTEX_LOCATION}-aiplatform.googleapis.com`;
    return {
      url: `https://${host}/v1/projects/${VERTEX_PROJECT}/locations/${VERTEX_LOCATION}/publishers/google/models/${MODEL}:${method}${query}`,
      headers: { authorization: `Bearer ${await vertexToken()}` },
    };
  }
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new LlmError("No Gemini backend configured (set VERTEX_PROJECT or GEMINI_API_KEY)");
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:${method}${query}`,
    headers: { "x-goog-api-key": key },
  };
}

export interface Prompt {
  system: string;
  user: string;
  jsonSchema?: object;
  temperature?: number;
}

const body = ({ system, user, jsonSchema, temperature = 0.4 }: Prompt) =>
  JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig: {
      temperature,
      maxOutputTokens: 4096,
      ...(jsonSchema && { responseMimeType: "application/json", responseJsonSchema: jsonSchema }),
    },
  });

async function post(method: "generateContent" | "streamGenerateContent", prompt: Prompt): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const { url, headers } = await endpoint(method);
    const res = await fetch(url, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: body(prompt),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return res;
    await res.body?.cancel();
    if (!TRANSIENT.has(res.status) || attempt >= RETRIES) throw new LlmError(`Gemini responded ${res.status}`);
    await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
  }
}

interface GeminiChunk {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
}

const textOf = (chunk: GeminiChunk): string =>
  chunk.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text ?? "").join("") ?? "";

/** One-shot generation constrained to `jsonSchema`; returns the parsed (still unvalidated) JSON. */
export async function generateJson(prompt: Prompt & { jsonSchema: object }): Promise<unknown> {
  const res = await post("generateContent", prompt);
  const text = textOf((await res.json()) as GeminiChunk);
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
  for (let done = false; !done; ) {
    const read = await reader.read();
    done = read.done;
    buffer += read.value ?? "";
    const lines = buffer.split("\n");
    buffer = done ? "" : (lines.pop() ?? ""); // keep a partial line for the next chunk; flush everything at the end
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const text = textOf(JSON.parse(line.slice(5)) as GeminiChunk);
      if (text) yield text;
    }
  }
}
