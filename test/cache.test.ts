import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createCache } from "../src/cache.ts";

/** A loader that resolves to `value` and records how often it ran. */
function countingLoader<V>(value: V) {
  const state = { calls: 0 };
  const load = async (): Promise<V> => {
    state.calls++;
    return value;
  };
  return { load, state };
}

describe("createCache", () => {
  it("returns the cached promise within the TTL", async () => {
    const cache = createCache<string>(1_000);
    const { load, state } = countingLoader("a");
    assert.equal(await cache.get("k", load, 0), "a");
    assert.equal(await cache.get("k", load, 999), "a");
    assert.equal(state.calls, 1);
  });

  it("reloads once the TTL has elapsed", async () => {
    const cache = createCache<string>(1_000);
    const { load, state } = countingLoader("a");
    await cache.get("k", load, 0);
    await cache.get("k", load, 1_000);
    assert.equal(state.calls, 2);
  });

  it("shares one in-flight promise between concurrent callers", async () => {
    const cache = createCache<number>(1_000);
    let calls = 0;
    let release: (n: number) => void = () => {};
    const load = () => {
      calls++;
      return new Promise<number>((resolve) => {
        release = resolve;
      });
    };
    const first = cache.get("k", load, 0);
    const second = cache.get("k", load, 1);
    assert.equal(first, second);
    release(42);
    assert.deepEqual(await Promise.all([first, second]), [42, 42]);
    assert.equal(calls, 1);
  });

  it("evicts rejected loads so the next get retries", async () => {
    const cache = createCache<string>(10_000);
    await assert.rejects(
      cache.get("k", () => Promise.reject(new Error("boom")), 0),
      /boom/,
    );
    assert.equal(cache.size, 0);
    assert.equal(await cache.get("k", async () => "ok", 1), "ok");
  });

  it("keeps keys independent", async () => {
    const cache = createCache<string>(1_000);
    assert.equal(await cache.get("a", async () => "A", 0), "A");
    assert.equal(await cache.get("b", async () => "B", 0), "B");
    assert.equal(cache.size, 2);
  });

  it("evicts the oldest entry when the size cap is reached", async () => {
    const cache = createCache<string>(10_000, 2);
    await cache.get("a", async () => "A", 0);
    await cache.get("b", async () => "B", 0);
    await cache.get("c", async () => "C", 0);
    assert.equal(cache.size, 2);
    const reload = countingLoader("A2");
    assert.equal(await cache.get("a", reload.load, 0), "A2"); // "a" was evicted
    assert.equal(reload.state.calls, 1);
  });

  it("keeps a recently read key when evicting (LRU)", async () => {
    const cache = createCache<string>(10_000, 2);
    await cache.get("a", async () => "A", 0);
    await cache.get("b", async () => "B", 0);
    await cache.get("a", async () => "A2", 1); // touch "a": "b" is now least recently used
    await cache.get("c", async () => "C", 2);
    const kept = countingLoader("A3");
    assert.equal(await cache.get("a", kept.load, 3), "A");
    assert.equal(kept.state.calls, 0);
    const evicted = countingLoader("B2");
    assert.equal(await cache.get("b", evicted.load, 3), "B2");
  });
});
