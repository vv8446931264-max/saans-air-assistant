/** Contract shared by every model provider, so providers never depend on each other. */

/** One model call: system instruction, user turn, and optional JSON Schema for structured output. */
export interface Prompt {
  system: string;
  user: string;
  jsonSchema?: object;
  temperature?: number;
}

/** A prompt that must return JSON matching `jsonSchema`. */
export type StructuredPrompt = Prompt & { jsonSchema: object };

export type ProviderName = "bedrock" | "gemini";

export interface Provider {
  name: ProviderName;
  /** Returns the model's JSON output; callers must still validate it. */
  generateJson: (prompt: StructuredPrompt) => Promise<unknown>;
  /** Yields plain-text deltas as the model produces them. */
  streamText: (prompt: Prompt) => AsyncGenerator<string>;
}

/** A provider-level failure (bad status, empty or malformed output). Safe to log, never sent to clients. */
export class LlmError extends Error {}

/** Default sampling settings shared by all providers. */
export const DEFAULT_TEMPERATURE = 0.4;
export const MAX_OUTPUT_TOKENS = 4096;
export const MODEL_TIMEOUT_MS = 25_000;
