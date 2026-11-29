import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { airReport, profile } from "./fixtures.ts";

delete process.env.BEDROCK_MODEL_ID;
delete process.env.GEMINI_API_KEY;
delete process.env.VERTEX_PROJECT;
const llm = await import("../src/llm/index.ts");
const { generatePlan } = await import("../src/plan.ts");

describe("no AI provider configured", () => {
  it("generateStructured rejects with a clear message", async () => {
    await assert.rejects(
      llm.generateStructured({ system: "s", user: "u", jsonSchema: {} }, (raw) => raw),
      /No AI provider configured/,
    );
  });

  it("streamText rejects with a clear message", async () => {
    await assert.rejects(async () => {
      for await (const _chunk of llm.streamText({ system: "s", user: "u" })) {
        // no chunks expected
      }
    }, /No AI provider configured/);
  });

  it("generatePlan falls back to the rule-based plan", async () => {
    const result = await generatePlan(airReport(), profile(), "en");
    assert.equal(result.source, "fallback");
    assert.ok(result.plan.routine.length >= 2);
  });
});
