import assert from "node:assert/strict";
import { after, before, describe, it, mock, type TestContext } from "node:test";
import { aiPlanSchema } from "../src/schemas.ts";
import { aiPlan, airReport, profile } from "./fixtures.ts";

// Providers read their configuration at module load, so set the env first and import dynamically.
process.env.BEDROCK_MODEL_ID = "test.model";
process.env.GEMINI_API_KEY = "test-key";
delete process.env.VERTEX_PROJECT;
process.env.AWS_REGION = "ap-south-1";
process.env.AWS_ACCESS_KEY_ID = "AKIATESTTESTTESTTEST";
process.env.AWS_SECRET_ACCESS_KEY = "test-secret";
const { BedrockRuntimeClient, ConverseCommand, ConverseStreamCommand } =
  await import("@aws-sdk/client-bedrock-runtime");
const bedrock = await import("../src/llm/bedrock.ts");
const llm = await import("../src/llm/index.ts");
const { generatePlan } = await import("../src/plan.ts");

const schema = { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] };
const prompt = { system: "be helpful", user: "hello", jsonSchema: schema };
const toolReply = (input: unknown) => ({
  output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "1", name: "submit_result", input } }] } },
});
const geminiReply = (value: unknown) =>
  Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] });
const sse = (...texts: string[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        const enc = new TextEncoder();
        for (const text of texts)
          controller.enqueue(
            enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`),
          );
        controller.close();
      },
    }),
  );
const collect = async (stream: AsyncIterable<string>) => {
  const out: string[] = [];
  for await (const chunk of stream) out.push(chunk);
  return out;
};
const deltas = (...texts: (string | undefined)[]) =>
  (async function* () {
    for (const text of texts)
      yield text === undefined ? { messageStart: { role: "assistant" } } : { contentBlockDelta: { delta: { text } } };
  })();

/** Replaces the SDK transport: `respond` sees every command sent to Bedrock. */
function mockBedrock(t: TestContext, respond: (command: unknown) => unknown) {
  const sent: unknown[] = [];
  t.mock.method(BedrockRuntimeClient.prototype, "send", async (command: unknown) => {
    sent.push(command);
    return respond(command);
  });
  return sent;
}

function mockFetch(t: TestContext, respond: () => Response) {
  return t.mock.method(globalThis, "fetch", async () => respond());
}

before(() => {
  mock.method(console, "warn", () => {}); // silence expected failover warnings
});
after(() => mock.restoreAll());

describe("bedrock.generateJson", () => {
  it("is enabled when BEDROCK_MODEL_ID is set", () => assert.equal(bedrock.enabled, true));

  it("forces the submit_result tool and returns the tool input", async (t) => {
    const sent = mockBedrock(t, () => toolReply({ answer: "42" }));
    const result = await bedrock.generateJson(prompt);
    assert.deepEqual(result, { answer: "42" });
    assert.equal(sent.length, 1);
    const command = sent[0];
    assert.ok(command instanceof ConverseCommand);
    const input = command.input;
    assert.equal(input.modelId, "test.model");
    assert.deepEqual(input.system, [{ text: "be helpful" }]);
    assert.deepEqual(input.messages, [{ role: "user", content: [{ text: "hello" }] }]);
    assert.deepEqual(input.toolConfig?.toolChoice, { tool: { name: "submit_result" } });
    const spec = input.toolConfig?.tools?.[0]?.toolSpec;
    assert.equal(spec?.name, "submit_result");
    assert.deepEqual(spec?.inputSchema?.json, schema);
    assert.equal(input.inferenceConfig?.temperature, 0.4);
  });

  it("passes a custom temperature through", async (t) => {
    const sent = mockBedrock(t, () => toolReply({}));
    await bedrock.generateJson({ ...prompt, temperature: 0.9 });
    const command = sent[0];
    assert.ok(command instanceof ConverseCommand);
    assert.equal(command.input.inferenceConfig?.temperature, 0.9);
  });

  it("throws when the response contains only a text block", async (t) => {
    mockBedrock(t, () => ({ output: { message: { role: "assistant", content: [{ text: "sorry, no tool" }] } } }));
    await assert.rejects(bedrock.generateJson(prompt), /no structured output/);
  });

  it("throws when the response has no output at all", async (t) => {
    mockBedrock(t, () => ({}));
    await assert.rejects(bedrock.generateJson(prompt), /no structured output/);
  });
});

describe("bedrock.streamText", () => {
  it("yields the text deltas in order and skips events without text", async (t) => {
    const sent = mockBedrock(t, () => ({ stream: deltas(undefined, "Hel", "lo", "", " world") }));
    assert.deepEqual(await collect(bedrock.streamText({ system: "s", user: "u" })), ["Hel", "lo", " world"]);
    const command = sent[0];
    assert.ok(command instanceof ConverseStreamCommand);
    assert.equal(command.input.modelId, "test.model");
    assert.equal(command.input.toolConfig, undefined);
  });

  it("yields nothing when the response has no stream", async (t) => {
    mockBedrock(t, () => ({}));
    assert.deepEqual(await collect(bedrock.streamText({ system: "s", user: "u" })), []);
  });
});

describe("llm.generateStructured", () => {
  const parse = (raw: unknown) => {
    const value = raw as { answer?: unknown };
    if (typeof value.answer !== "string") throw new Error("bad shape");
    return value.answer;
  };

  it("uses Bedrock first and never calls Gemini on success", async (t) => {
    mockBedrock(t, () => toolReply({ answer: "from bedrock" }));
    const fetchMock = mockFetch(t, () => geminiReply({ answer: "from gemini" }));
    assert.deepEqual(await llm.generateStructured(prompt, parse), { provider: "bedrock", data: "from bedrock" });
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  it("fails over to Gemini when Bedrock throws", async (t) => {
    mockBedrock(t, () => {
      throw Object.assign(new Error("not authorized to invoke model"), { name: "AccessDeniedException" });
    });
    const fetchMock = mockFetch(t, () => geminiReply({ answer: "from gemini" }));
    assert.deepEqual(await llm.generateStructured(prompt, parse), { provider: "gemini", data: "from gemini" });
    assert.equal(fetchMock.mock.callCount(), 1);
  });

  it("fails over to Gemini when Bedrock returns data that fails parse", async (t) => {
    mockBedrock(t, () => toolReply({ wrong: true }));
    const fetchMock = mockFetch(t, () => geminiReply({ answer: "from gemini" }));
    assert.deepEqual(await llm.generateStructured(prompt, parse), { provider: "gemini", data: "from gemini" });
    assert.equal(fetchMock.mock.callCount(), 1);
  });

  it("rejects with the last error when every provider fails", async (t) => {
    mockBedrock(t, () => {
      throw new Error("bedrock down");
    });
    mockFetch(t, () => new Response("bad request", { status: 400 }));
    await assert.rejects(llm.generateStructured(prompt, parse), /Gemini responded 400/);
  });
});

describe("llm.streamText", () => {
  it("streams only Bedrock chunks when Bedrock works", async (t) => {
    mockBedrock(t, () => ({ stream: deltas("a", "b") }));
    const fetchMock = mockFetch(t, () => sse("gemini"));
    assert.deepEqual(await collect(llm.streamText({ system: "s", user: "u" })), ["a", "b"]);
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  it("falls over to the Gemini SSE stream when Bedrock rejects", async (t) => {
    mockBedrock(t, () => {
      throw new Error("throttled");
    });
    mockFetch(t, () => sse("Hello", " there"));
    assert.deepEqual(await collect(llm.streamText({ system: "s", user: "u" })), ["Hello", " there"]);
  });

  it("throws the last error when both providers fail to start", async (t) => {
    mockBedrock(t, () => {
      throw new Error("throttled");
    });
    mockFetch(t, () => new Response("nope", { status: 400 }));
    await assert.rejects(collect(llm.streamText({ system: "s", user: "u" })), /Gemini responded 400/);
  });
});

describe("generatePlan with provider failover", () => {
  let n = 0;
  /** Distinct profile per test so the 30-minute plan cache never masks a call. */
  const uniqueProfile = () => profile({ home: { roomM2: 30 + ++n, purifierCadr: 0, cooking: "lpg", heating: "none" } });

  it("reports source bedrock when Bedrock returns a valid plan", async (t) => {
    mockBedrock(t, () => toolReply(aiPlan()));
    const fetchMock = mockFetch(t, () => geminiReply(aiPlan()));
    const result = await generatePlan(airReport(), uniqueProfile(), "en");
    assert.equal(result.source, "bedrock");
    assert.deepEqual(result.plan, aiPlan());
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  it("reports source gemini when Bedrock fails but Gemini succeeds", async (t) => {
    mockBedrock(t, () => {
      throw new Error("bedrock down");
    });
    mockFetch(t, () => geminiReply(aiPlan()));
    assert.equal((await generatePlan(airReport(), uniqueProfile(), "en")).source, "gemini");
  });

  it("falls back to the rule-based plan when both providers fail", async (t) => {
    mockBedrock(t, () => {
      throw new Error("bedrock down");
    });
    mockFetch(t, () => new Response("bad", { status: 400 }));
    const result = await generatePlan(airReport(), uniqueProfile(), "en");
    assert.equal(result.source, "fallback");
    assert.doesNotThrow(() => aiPlanSchema.parse(result.plan));
  });
});
