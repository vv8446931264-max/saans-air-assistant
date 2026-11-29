/**
 * Provider failover: Amazon Bedrock first (when BEDROCK_MODEL_ID is set), then Google Gemini.
 * Callers get one API; results report which provider answered. If every provider fails the caller
 * falls back to the rule-based plan, so the app always answers.
 */
import { errorFields, log } from "../log.ts";
import * as bedrock from "./bedrock.ts";
import * as gemini from "./gemini.ts";
import { LlmError, type Prompt, type Provider, type ProviderName, type StructuredPrompt } from "./types.ts";

export type { ProviderName } from "./types.ts";

const providers: readonly Provider[] = [
  ...(bedrock.enabled ? [{ name: "bedrock" as const, ...bedrock }] : []),
  ...(gemini.enabled ? [{ name: "gemini" as const, ...gemini }] : []),
];

const noProvider = (): LlmError =>
  new LlmError("No AI provider configured (set BEDROCK_MODEL_ID, VERTEX_PROJECT or GEMINI_API_KEY)");

/**
 * Structured generation with failover. `parse` validates inside the loop, so a malformed answer
 * from one provider also fails over to the next.
 * @returns The validated data and the provider that produced it.
 * @throws The last provider error when every provider fails.
 */
export async function generateStructured<T>(
  prompt: StructuredPrompt,
  parse: (raw: unknown) => T,
): Promise<{ provider: ProviderName; data: T }> {
  let lastError: unknown = noProvider();
  for (const provider of providers) {
    try {
      return { provider: provider.name, data: parse(await provider.generateJson(prompt)) };
    } catch (error) {
      lastError = error;
      log.warn("provider failed, trying next", { provider: provider.name, ...errorFields(error) });
    }
  }
  throw lastError;
}

/**
 * Streams from the first provider that produces a first chunk. Once streaming has started, a
 * failure propagates (the client already has partial text).
 */
export async function* streamText(prompt: Prompt): AsyncGenerator<string> {
  let lastError: unknown = noProvider();
  for (const provider of providers) {
    const stream = provider.streamText(prompt);
    let first: IteratorResult<string>;
    try {
      first = await stream.next();
    } catch (error) {
      lastError = error;
      log.warn("provider stream failed, trying next", { provider: provider.name, ...errorFields(error) });
      continue;
    }
    if (!first.done) yield first.value;
    yield* stream;
    return;
  }
  throw lastError;
}
