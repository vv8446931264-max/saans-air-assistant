/**
 * Provider failover: Amazon Bedrock first (when BEDROCK_MODEL_ID is set), then Google Gemini.
 * Callers get one API; the plan reports which provider answered. If every provider fails the
 * caller falls back to the rule-based plan, so the app always answers.
 */
import * as bedrock from "./bedrock.ts";
import * as gemini from "./gemini.ts";
import type { Prompt } from "./gemini.ts";

export type ProviderName = "bedrock" | "gemini";

interface Provider {
  name: ProviderName;
  generateJson: (prompt: Prompt & { jsonSchema: object }) => Promise<unknown>;
  streamText: (prompt: Prompt) => AsyncGenerator<string>;
}

const providers: Provider[] = [
  ...(bedrock.enabled ? [{ name: "bedrock" as const, ...bedrock }] : []),
  ...(gemini.enabled ? [{ name: "gemini" as const, ...gemini }] : []),
];

const noProvider = () => new Error("No AI provider configured (set BEDROCK_MODEL_ID, VERTEX_PROJECT or GEMINI_API_KEY)");

/** Structured generation; `parse` validates inside the failover loop, so a malformed answer also fails over. */
export async function generateStructured<T>(
  prompt: Prompt & { jsonSchema: object },
  parse: (raw: unknown) => T,
): Promise<{ provider: ProviderName; data: T }> {
  let lastError: unknown = noProvider();
  for (const provider of providers) {
    try {
      return { provider: provider.name, data: parse(await provider.generateJson(prompt)) };
    } catch (error) {
      lastError = error;
      console.warn(`${provider.name} failed, trying next provider:`, (error as Error).message);
    }
  }
  throw lastError;
}

/** Streams from the first provider that produces a first chunk; failures after streaming starts propagate. */
export async function* streamText(prompt: Prompt): AsyncGenerator<string> {
  let lastError: unknown = noProvider();
  for (const provider of providers) {
    const stream = provider.streamText(prompt);
    let first: IteratorResult<string>;
    try {
      first = await stream.next();
    } catch (error) {
      lastError = error;
      console.warn(`${provider.name} stream failed, trying next provider:`, (error as Error).message);
      continue;
    }
    if (!first.done) yield first.value;
    yield* stream;
    return;
  }
  throw lastError;
}
