import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { commuteImpact, INDOOR, indoorPm25, indoorScenarios } from "../src/impact.ts";

describe("commuteImpact", () => {
  it("computes the weekly emissions of a 12 km car commute over 5 days", () => {
    assert.equal(commuteImpact("car", 12, 5).currentWeeklyKgCo2, 18);
  });

  it("quantifies switching a 12 km car commute to metro", () => {
    const metro = commuteImpact("car", 12, 5).swaps.find((s) => s.mode === "metro");
    assert.deepEqual(metro, { mode: "metro", weeklyKgCo2Saved: 14.4, yearlyKgCo2Saved: 691 });
  });

  it("excludes walking beyond 3 km and cycling beyond 10 km", () => {
    const modes = commuteImpact("car", 12, 5).swaps.map((s) => s.mode);
    assert.ok(!modes.includes("walk"));
    assert.ok(!modes.includes("bicycle"));
  });

  it("includes walking and cycling for short trips, up to the limits", () => {
    const short = commuteImpact("car", 2, 5).swaps.map((s) => s.mode);
    assert.ok(short.includes("walk") && short.includes("bicycle"));
    assert.ok(commuteImpact("car", 3, 5).swaps.some((s) => s.mode === "walk"));
    assert.ok(!commuteImpact("car", 3.1, 5).swaps.some((s) => s.mode === "walk"));
    assert.ok(commuteImpact("car", 10, 5).swaps.some((s) => s.mode === "bicycle"));
    assert.ok(!commuteImpact("car", 10.1, 5).swaps.some((s) => s.mode === "bicycle"));
  });

  it("offers no swaps for modes that already emit nothing", () => {
    for (const mode of ["walk", "wfh", "bicycle"] as const) {
      const result = commuteImpact(mode, 5, 5);
      assert.equal(result.currentWeeklyKgCo2, 0);
      assert.deepEqual(result.swaps, []);
    }
  });

  it("returns at most three swaps, sorted by weekly saving, descending", () => {
    const { swaps } = commuteImpact("car", 2, 5);
    assert.equal(swaps.length, 3);
    const savings = swaps.map((s) => s.weeklyKgCo2Saved);
    assert.deepEqual(
      savings,
      [...savings].sort((a, b) => b - a),
    );
  });

  it("never suggests a swap that emits more than the current mode", () => {
    const { swaps } = commuteImpact("metro", 8, 5);
    assert.deepEqual(
      swaps.map((s) => s.mode),
      ["bicycle"],
    );
    assert.ok(swaps.every((s) => s.weeklyKgCo2Saved > 0));
  });

  it("returns no swaps and zero emissions for a zero-km commute", () => {
    assert.deepEqual(commuteImpact("car", 0, 5), { currentWeeklyKgCo2: 0, swaps: [] });
  });

  it("returns no swaps and zero emissions for zero commuting days", () => {
    assert.deepEqual(commuteImpact("car", 12, 0), { currentWeeklyKgCo2: 0, swaps: [] });
  });
});

describe("indoorPm25", () => {
  const room = { outdoor: 100, roomM3: 55 };

  it("matches the mass balance P·a·C_out / (a + k + CADR/V) for hand-computed cases", () => {
    // Closed: 0.8 × 0.5 × 100 / (0.5 + 0.2) = 57.14; open: 1 × 3 × 100 / (3 + 0.2) = 93.75
    assert.equal(indoorPm25({ ...room, cadr: 0, ventilation: INDOOR.closed }), 57.1);
    assert.equal(indoorPm25({ ...room, cadr: 0, ventilation: INDOOR.open }), 93.8);
    // A 250 m³/h purifier adds 250 / 55 = 4.55 air changes: 40 / 5.25 = 7.63
    assert.equal(indoorPm25({ ...room, cadr: 250, ventilation: INDOOR.closed }), 7.6);
  });

  it("approaches the outdoor level when ventilation dwarfs deposition and filtration", () => {
    assert.equal(indoorPm25({ ...room, cadr: 0, ventilation: { achPerH: 1e9, penetration: 1 } }), 100);
  });
});

describe("indoorScenarios", () => {
  it("orders scenarios: purifier < closed windows < open windows <= outdoor", () => {
    const s = indoorScenarios(150, 20, 250);
    assert.ok(s.withPurifier < s.closedNoPurifier);
    assert.ok(s.closedNoPurifier < s.windowsOpen);
    assert.ok(s.windowsOpen <= s.outdoorPm25);
  });

  it("falls back to a typical purifier when CADR is 0", () => {
    const s = indoorScenarios(150, 20, 0);
    assert.equal(s.purifierCadr, INDOOR.typicalCadr);
    assert.equal(s.purifierCadr, 250);
    assert.deepEqual(s, indoorScenarios(150, 20, 250));
  });

  it("keeps a user-supplied CADR", () => {
    assert.equal(indoorScenarios(150, 20, 400).purifierCadr, 400);
  });

  it("lowers indoor PM2.5 with a bigger purifier", () => {
    assert.ok(indoorScenarios(150, 20, 500).withPurifier < indoorScenarios(150, 20, 150).withPurifier);
  });

  it("derives room volume from floor area and ceiling height", () => {
    assert.equal(indoorScenarios(100, 20, 0).roomM3, 55);
    assert.equal(indoorScenarios(100, 13, 0).roomM3, Math.round(13 * 2.75));
  });

  it("scales linearly with outdoor PM2.5 (within rounding)", () => {
    const a = indoorScenarios(100, 20, 250);
    const b = indoorScenarios(200, 20, 250);
    for (const key of ["closedNoPurifier", "withPurifier", "windowsOpen"] as const) {
      assert.ok(Math.abs(b[key] - 2 * a[key]) <= 0.2, key);
    }
  });

  it("is all zeros for perfectly clean outdoor air", () => {
    const s = indoorScenarios(0, 20, 250);
    assert.deepEqual([s.closedNoPurifier, s.withPurifier, s.windowsOpen], [0, 0, 0]);
  });
});
