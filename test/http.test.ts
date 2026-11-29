import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { z } from "zod";
import { clientIp, encodingFor, HttpError, MAX_BODY_BYTES, readJson, sendJson, validate } from "../src/http.ts";

const req = (headers: Record<string, string | string[]> = {}, remoteAddress?: string) =>
  ({ headers, socket: { remoteAddress } }) as unknown as IncomingMessage;

const bodyReq = (body: string | Buffer[], headers: Record<string, string> = { "content-type": "application/json" }) =>
  Object.assign(Readable.from(typeof body === "string" ? [Buffer.from(body)] : body), {
    headers,
  }) as unknown as IncomingMessage;

function fakeRes() {
  const state = { status: 0, headers: {} as Record<string, string | number>, body: Buffer.alloc(0) as Buffer };
  const res = {
    writeHead(status: number, headers: Record<string, string | number>) {
      state.status = status;
      state.headers = headers;
      return res;
    },
    end(body: Buffer) {
      state.body = body;
      return res;
    },
  };
  return { res: res as unknown as ServerResponse, state };
}

describe("encodingFor", () => {
  it("prefers br, then gzip, else null", () => {
    assert.equal(encodingFor(req({ "accept-encoding": "gzip, deflate, br" })), "br");
    assert.equal(encodingFor(req({ "accept-encoding": "gzip" })), "gzip");
    assert.equal(encodingFor(req({ "accept-encoding": "identity" })), null);
    assert.equal(encodingFor(req()), null);
  });

  it("does not treat 'brotli' as br", () => {
    assert.equal(encodingFor(req({ "accept-encoding": "brotli" })), null);
  });
});

describe("validate", () => {
  const schema = z.object({ a: z.object({ b: z.number() }) });

  it("returns parsed data", () => {
    assert.deepEqual(validate(schema, { a: { b: 1 } }), { a: { b: 1 } });
  });

  it("throws a 400 naming the field path", () => {
    assert.throws(
      () => validate(schema, { a: { b: "x" } }),
      (error: unknown) => error instanceof HttpError && error.status === 400 && /^Invalid a\.b:/.test(error.message),
    );
  });

  it("names the request when the issue has no path", () => {
    assert.throws(
      () => validate(z.string(), 5),
      (error: unknown) => error instanceof HttpError && error.status === 400 && /^Invalid request:/.test(error.message),
    );
  });
});

describe("clientIp", () => {
  it("uses the last X-Forwarded-For entry, trimmed", () => {
    assert.equal(clientIp(req({ "x-forwarded-for": "1.1.1.1, 2.2.2.2 ,  3.3.3.3 " }, "9.9.9.9")), "3.3.3.3");
  });

  it("falls back to the socket address, then 'unknown'", () => {
    assert.equal(clientIp(req({}, "9.9.9.9")), "9.9.9.9");
    assert.equal(clientIp(req({ "x-forwarded-for": " " }, "9.9.9.9")), "9.9.9.9");
    assert.equal(clientIp(req()), "unknown");
  });

  it("reads a repeated header (string[]) as one comma-joined list", () => {
    assert.equal(clientIp(req({ "x-forwarded-for": ["1.1.1.1", "2.2.2.2, 3.3.3.3"] }, "9.9.9.9")), "3.3.3.3");
    assert.equal(encodingFor(req({ "accept-encoding": ["identity", "gzip"] })), "gzip");
  });
});

describe("HttpError", () => {
  it("carries a status and message", () => {
    const error = new HttpError(418, "teapot");
    assert.equal(error.status, 418);
    assert.equal(error.message, "teapot");
    assert.ok(error instanceof Error);
  });
});

describe("readJson", () => {
  it("parses a JSON body", async () => {
    assert.deepEqual(await readJson(bodyReq('{"x":1}')), { x: 1 });
  });

  it("rejects a non-JSON content type with 415", async () => {
    await assert.rejects(readJson(bodyReq("{}", { "content-type": "text/plain" })), { status: 415 });
    await assert.rejects(readJson(bodyReq("{}", {})), { status: 415 });
  });

  it("rejects oversized bodies with 413", async () => {
    await assert.rejects(readJson(bodyReq([Buffer.alloc(MAX_BODY_BYTES), Buffer.alloc(1)])), { status: 413 });
  });

  it("rejects malformed JSON with 400", async () => {
    await assert.rejects(readJson(bodyReq("{nope")), { status: 400, message: "Malformed JSON" });
  });
});

describe("sendJson", () => {
  const large = { text: "air quality ".repeat(300) };

  it("sends small payloads uncompressed even when compression is accepted", () => {
    const { res, state } = fakeRes();
    sendJson(req({ "accept-encoding": "br, gzip" }), res, { status: 200, body: { ok: true } });
    assert.equal(state.status, 200);
    assert.equal(state.headers["content-encoding"], undefined);
    assert.equal(state.headers["cache-control"], "no-store");
    assert.deepEqual(JSON.parse(state.body.toString()), { ok: true });
    assert.equal(state.headers["content-length"], state.body.length);
  });

  it("gzips large payloads when gzip is accepted", () => {
    const { res, state } = fakeRes();
    sendJson(req({ "accept-encoding": "gzip" }), res, { status: 201, body: large, cache: "public, max-age=60" });
    assert.equal(state.status, 201);
    assert.equal(state.headers["content-encoding"], "gzip");
    assert.equal(state.headers["cache-control"], "public, max-age=60");
    assert.deepEqual(JSON.parse(gunzipSync(state.body).toString()), large);
    assert.equal(state.headers["content-length"], state.body.length);
  });

  it("uses brotli for large payloads when br is accepted", () => {
    const { res, state } = fakeRes();
    sendJson(req({ "accept-encoding": "gzip, br" }), res, { status: 200, body: large });
    assert.equal(state.headers["content-encoding"], "br");
    assert.deepEqual(JSON.parse(brotliDecompressSync(state.body).toString()), large);
  });

  it("leaves large payloads uncompressed when the client accepts nothing", () => {
    const { res, state } = fakeRes();
    sendJson(req(), res, { status: 200, body: large });
    assert.equal(state.headers["content-encoding"], undefined);
    assert.deepEqual(JSON.parse(state.body.toString()), large);
  });
});
