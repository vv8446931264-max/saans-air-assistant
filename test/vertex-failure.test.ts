import assert from "node:assert/strict";
import { describe, it } from "node:test";

// Separate file from vertex.test.ts: the token cache is module state, and this one needs it empty.
process.env.VERTEX_PROJECT = "demo-project";
process.env.VERTEX_LOCATION = "global";
delete process.env.GEMINI_API_KEY;
delete process.env.BEDROCK_MODEL_ID;
const gemini = await import("../src/llm/gemini.ts");

describe("Gemini on Vertex AI (global location)", () => {
  it("throws when the metadata server rejects the token request", async (t) => {
    const urls: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: string | URL) => {
      urls.push(String(url));
      return new Response("denied", { status: 403 });
    });
    await assert.rejects(
      gemini.generateJson({ system: "s", user: "u", jsonSchema: {} }),
      /Metadata token request failed \(403\)/,
    );
    assert.equal(urls.length, 1);
  });

  it("uses the bare aiplatform host and the streaming endpoint", async (t) => {
    const urls: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: string | URL) => {
      urls.push(String(url));
      if (urls.length === 1) return Response.json({ access_token: "t", expires_in: 3600 });
      return new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "hi" }] } }] })}\n\n`);
    });
    const out: string[] = [];
    for await (const chunk of gemini.streamText({ system: "s", user: "u" })) out.push(chunk);
    assert.deepEqual(out, ["hi"]);
    const streamUrl = urls[1];
    assert.ok(streamUrl !== undefined, "expected a streaming request");
    assert.match(
      streamUrl,
      /^https:\/\/aiplatform\.googleapis\.com\/v1\/projects\/demo-project\/locations\/global\/.*:streamGenerateContent\?alt=sse$/,
    );
  });
});
