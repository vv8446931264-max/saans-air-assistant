/**
 * Amazon Bedrock client (Converse API). On AWS Lambda it authenticates with the function's IAM
 * execution role, so no key exists anywhere. Structured output is a forced tool call whose input
 * schema is our Zod-derived JSON Schema.
 */
import type { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import type { DocumentType } from "@smithy/types";
import { config } from "../config.ts";
import {
  DEFAULT_TEMPERATURE,
  LlmError,
  MAX_OUTPUT_TOKENS,
  MODEL_TIMEOUT_MS,
  type Prompt,
  type StructuredPrompt,
} from "./types.ts";

const MODEL = config.BEDROCK_MODEL_ID; // e.g. global.amazon.nova-2-lite-v1:0
const TOOL = "submit_result";

export const enabled = Boolean(MODEL);

let client: BedrockRuntimeClient | null = null;

let sdk: Promise<typeof import("@aws-sdk/client-bedrock-runtime")> | null = null;

/** The AWS SDK module, imported on first use and cached, so cold starts without Bedrock never evaluate it. */
const loadSdk = () => (sdk ??= import("@aws-sdk/client-bedrock-runtime"));

/** Lazily created so cold starts without Bedrock never pay for SDK setup. Region comes from AWS_REGION. */
async function bedrock(): Promise<BedrockRuntimeClient> {
  const { BedrockRuntimeClient: Client } = await loadSdk();
  return (client ??= new Client({ maxAttempts: 2 }));
}

/** Fields common to Converse and ConverseStream requests. */
const request = ({ system, user, temperature = DEFAULT_TEMPERATURE }: Prompt) => ({
  modelId: MODEL,
  system: [{ text: system }],
  messages: [{ role: "user" as const, content: [{ text: user }] }],
  inferenceConfig: { temperature, maxTokens: MAX_OUTPUT_TOKENS },
});

/**
 * One-shot generation forced through a tool call, so the model must answer with schema-shaped JSON.
 * @returns The tool input object (still unvalidated).
 * @throws {LlmError} When the model answers without the tool call.
 */
export async function generateJson(prompt: StructuredPrompt): Promise<unknown> {
  const { ConverseCommand } = await loadSdk();
  const res = await (
    await bedrock()
  ).send(
    new ConverseCommand({
      ...request(prompt),
      toolConfig: {
        tools: [
          {
            toolSpec: {
              name: TOOL,
              description: "Return the result as structured data.",
              inputSchema: { json: prompt.jsonSchema as DocumentType },
            },
          },
        ],
        toolChoice: { tool: { name: TOOL } },
      },
    }),
    { abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS) },
  );
  const input = res.output?.message?.content?.find((block) => block.toolUse)?.toolUse?.input;
  if (input === undefined) throw new LlmError("Bedrock returned no structured output");
  return input;
}

/** Streams plain-text deltas from ConverseStream. */
export async function* streamText(prompt: Prompt): AsyncGenerator<string> {
  const { ConverseStreamCommand } = await loadSdk();
  const res = await (
    await bedrock()
  ).send(new ConverseStreamCommand(request(prompt)), {
    abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
  });
  for await (const event of res.stream ?? []) {
    const text = event.contentBlockDelta?.delta?.text;
    if (text) yield text;
  }
}
