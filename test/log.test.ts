import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { errorFields, log } from "../src/log.ts";

function capture(t: TestContext) {
  const out: string[] = [];
  const err: string[] = [];
  t.mock.method(process.stdout, "write", (chunk: string) => (out.push(chunk), true));
  t.mock.method(process.stderr, "write", (chunk: string) => (err.push(chunk), true));
  return { out, err };
}

describe("log", () => {
  it("writes info and warn as one JSON line to stdout", (t) => {
    const { out, err } = capture(t);
    log.info("hello", { a: 1 });
    log.warn("careful");
    assert.equal(err.length, 0);
    assert.equal(out.length, 2);
    assert.ok(out.every((line) => line.endsWith("\n")));
    const first = JSON.parse(out[0]!) as Record<string, unknown>;
    assert.equal(first.level, "info");
    assert.equal(first.message, "hello");
    assert.equal(first.a, 1);
    assert.ok(!Number.isNaN(Date.parse(String(first.time))));
    assert.equal((JSON.parse(out[1]!) as Record<string, unknown>).level, "warn");
  });

  it("writes errors to stderr", (t) => {
    const { out, err } = capture(t);
    log.error("boom", { code: 7 });
    assert.equal(out.length, 0);
    const line = JSON.parse(err[0]!) as Record<string, unknown>;
    assert.deepEqual([line.level, line.message, line.code], ["error", "boom", 7]);
  });

  it("errorFields describes Error and non-Error values", () => {
    assert.deepEqual(errorFields(new TypeError("bad")), { error: "bad", name: "TypeError" });
    assert.deepEqual(errorFields("oops"), { error: "oops" });
    assert.deepEqual(errorFields(42), { error: "42" });
  });
});
