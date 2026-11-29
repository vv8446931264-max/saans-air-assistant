import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { errorMessage, fetchJson, messageOf, postJson, streamText } from "../../public/js/api.js";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const mockFetch = (res: Response): void => {
  mock.method(globalThis, "fetch", () => Promise.resolve(res));
};

afterEach(() => {
  mock.restoreAll();
});

describe("fetchJson", () => {
  it("returns the decoded body on success", async () => {
    mockFetch(json({ ok: 1 }));
    assert.deepEqual(await fetchJson("/api/x"), { ok: 1 });
  });
  it("throws the server's JSON error message", async () => {
    mockFetch(json({ error: "Too many requests" }, 429));
    await assert.rejects(fetchJson("/api/x"), { message: "Too many requests" });
  });
  it("throws a generic message for non-JSON error bodies", async () => {
    mockFetch(new Response("<html>bad gateway</html>", { status: 502 }));
    await assert.rejects(fetchJson("/api/x"), { message: "Request failed (502)." });
  });
  it("ignores JSON bodies without a string error field", async () => {
    assert.equal(await errorMessage(json({ error: 5 }, 500)), "Request failed (500).");
    assert.equal(await errorMessage(json(null, 500)), "Request failed (500).");
  });
});

describe("helpers", () => {
  it("postJson builds a JSON POST", () => {
    const init = postJson({ a: 1 });
    assert.equal(init.method, "POST");
    assert.equal(init.body, '{"a":1}');
  });
  it("messageOf prefers Error messages", () => {
    assert.equal(messageOf(new Error("x"), "fb"), "x");
    assert.equal(messageOf("x", "fb"), "fb");
  });
});

describe("streamText", () => {
  it("concatenates chunks from the response stream, including split multibyte characters", async () => {
    const bytes = new TextEncoder().encode("Hello, श्वास");
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, 9));
        c.enqueue(bytes.slice(9));
        c.close();
      },
    });
    mockFetch(new Response(stream, { status: 200 }));
    const parts: string[] = [];
    await streamText("/api/ask", { q: 1 }, (t) => parts.push(t));
    assert.equal(parts.join(""), "Hello, श्वास");
    assert.ok(parts.length >= 2);
  });
  it("throws the server's error when the request fails", async () => {
    mockFetch(json({ error: "nope" }, 400));
    await assert.rejects(
      streamText("/api/ask", {}, () => undefined),
      { message: "nope" },
    );
  });
});
