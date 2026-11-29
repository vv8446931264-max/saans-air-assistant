import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRateLimiter } from "../src/ratelimit.ts";

describe("createRateLimiter", () => {
  it("allows a burst up to capacity then blocks", () => {
    const allow = createRateLimiter(3, 6);
    assert.deepEqual([allow("ip", 0), allow("ip", 0), allow("ip", 0), allow("ip", 0)], [true, true, true, false]);
  });

  it("refills over time", () => {
    const allow = createRateLimiter(2, 6); // one token every 10 s
    allow("ip", 0);
    allow("ip", 0);
    assert.equal(allow("ip", 5_000), false);
    assert.equal(allow("ip", 10_000), true);
    assert.equal(allow("ip", 10_000), false);
  });

  it("never refills beyond capacity", () => {
    const allow = createRateLimiter(2, 60);
    allow("ip", 0);
    const later = 3_600_000;
    assert.deepEqual([allow("ip", later), allow("ip", later), allow("ip", later)], [true, true, false]);
  });

  it("tracks keys independently", () => {
    const allow = createRateLimiter(1, 0);
    assert.equal(allow("a", 0), true);
    assert.equal(allow("a", 0), false);
    assert.equal(allow("b", 0), true);
  });

  it("bounds memory by dropping the oldest key when maxKeys is reached", () => {
    const allow = createRateLimiter(1, 0, 2);
    allow("a", 0);
    allow("b", 0);
    assert.equal(allow("a", 0), false);
    allow("c", 0); // evicts "a"
    assert.equal(allow("a", 0), true); // a fresh bucket proves "a" was dropped
  });
});
