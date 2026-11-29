import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aiPlan } from "./fixtures.ts";

// config is read at import time, so configure Vertex AI before importing the client.
process.env.VERTEX_PROJECT = "demo-project";
process.env.VERTEX_LOCATION = "us-central1";
process.env.GEMINI_MODEL = "test-model";
delete process.env.GEMINI_API_KEY;
delete process.env.BEDROCK_MODEL_ID;
const gemini = await import("../src/llm/gemini.ts");

const metadataUrl = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";
const prompt = { system: "s", user: "u", jsonSchema: { type: "object" } };

describe("Gemini on Vertex AI", () => {
  it("is enabled by VERTEX_PROJECT alone", () => {
    assert.equal(gemini.enabled, true);
  });

  it("fetches a metadata token once, caches it, and calls the regional endpoint with a bearer token", async (t) => {
    const calls: { url: string; init: RequestInit }[] = [];
    t.mock.method(globalThis, "fetch", async (url: string | URL, init: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url) === metadataUrl) return Response.json({ access_token: "tok-1", expires_in: 3600 });
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(aiPlan()) }] } }] });
    });

    assert.deepEqual(await gemini.generateJson(prompt), aiPlan());
    await gemini.generateJson(prompt);

    const metadata = calls.filter((c) => c.url === metadataUrl);
    assert.equal(metadata.length, 1, "token is cached across calls");
    const [metadataCall] = metadata;
    assert.ok(metadataCall, "expected a metadata call");
    assert.equal((metadataCall.init.headers as Record<string, string>)["Metadata-Flavor"], "Google");

    const generate = calls.filter((c) => c.url !== metadataUrl);
    assert.equal(generate.length, 2);
    const [generateCall] = generate;
    assert.ok(generateCall, "expected a generate call");
    assert.equal(
      generateCall.url,
      "https://us-central1-aiplatform.googleapis.com/v1/projects/demo-project/locations/us-central1/publishers/google/models/test-model:generateContent",
    );
    const headers = generateCall.init.headers as Record<string, string>;
    assert.equal(headers.authorization, "Bearer tok-1");
    assert.equal("x-goog-api-key" in headers, false);
  });
});
