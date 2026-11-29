/**
 * Amazon Bedrock client (Converse API). On AWS Lambda it authenticates with the function's IAM
 * execution role, so no key exists anywhere. Structured output is a forced tool call whose input
 * schema is our Zod-derived JSON Schema.
 */
import { BedrockRuntimeClient, ConverseCommand, ConverseStreamCommand } from "@aws-sdk/client-bedrock-runtime";
import type { DocumentType } from "@smithy/types";
import type { Prompt } from "./gemini.ts";

const MODEL = process.env.BEDROCK_MODEL_ID; // e.g. global.amazon.nova-2-lite-v1:0
const TIMEOUT_MS = 25_000;
const TOOL = "submit_result";

export const enabled = Boolean(MODEL);

let client: BedrockRuntimeClient | null = null;
const bedrock = () => (client ??= new BedrockRuntimeClient({ maxAttempts: 2 })); // region from AWS_REGION

const request = ({ system, user, temperature = 0.4 }: Prompt) => ({
  modelId: MODEL,
  system: [{ text: system }],
  messages: [{ role: "user" as const, content: [{ text: user }] }],
  inferenceConfig: { temperature, maxTokens: 4096 },
});

/** One-shot generation; returns the tool input object (still unvalidated). */
export async function generateJson(prompt: Prompt & { jsonSchema: object }): Promise<unknown> {
  const res = await bedrock().send(
    new ConverseCommand({
      ...request(prompt),
      toolConfig: {
        tools: [{ toolSpec: { name: TOOL, description: "Return the result as structured data.", inputSchema: { json: prompt.jsonSchema as DocumentType } } }],
        toolChoice: { tool: { name: TOOL } },
      },
    }),
    { abortSignal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  const input = res.output?.message?.content?.find((block) => block.toolUse)?.toolUse?.input;
  if (input === undefined) throw new Error("Bedrock returned no structured output");
  return input;
}

/** Streams plain text deltas from ConverseStream. */
export async function* streamText(prompt: Prompt): AsyncGenerator<string> {
  const res = await bedrock().send(new ConverseStreamCommand(request(prompt)), { abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
  for await (const event of res.stream ?? []) {
    const text = event.contentBlockDelta?.delta?.text;
    if (text) yield text;
  }
}
