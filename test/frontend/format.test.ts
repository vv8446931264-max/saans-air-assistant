import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fmtWindow, hhmm, levelOf, MODE_LABEL, num, sourceBadge } from "../../public/js/format.js";

describe("levelOf", () => {
  const cases: [number, number][] = [
    [0, 0],
    [50, 0],
    [51, 1],
    [100, 1],
    [101, 2],
    [150, 2],
    [151, 3],
    [200, 3],
    [201, 4],
    [300, 4],
    [301, 5],
    [999, 5],
  ];
  for (const [aqi, level] of cases) {
    it(`AQI ${aqi} is band ${level}`, () => assert.equal(levelOf(aqi), level));
  }
});

describe("hhmm", () => {
  it("slices HH:MM from a local ISO time", () => assert.equal(hhmm("2025-01-02T07:45"), "07:45"));
  it("ignores seconds", () => assert.equal(hhmm("2025-01-02T23:05:59"), "23:05"));
});

describe("num", () => {
  it("rounds to one decimal by default", () => assert.equal(num(12.345), "12.3"));
  it("drops a trailing .0", () => assert.equal(num(5), "5"));
  it("honours the decimals argument", () => assert.equal(num(12.6, 0), "13"));
  it("uses Indian digit grouping", () => assert.equal(num(1234567, 0), "12,34,567"));
});

describe("fmtWindow", () => {
  const w = { start: "2025-01-02T14:00", end: "2025-01-02T17:00", avgPm25: 31.26 };
  it("returns a fallback for null", () => assert.equal(fmtWindow(null, "2025-01-02T09:00"), "Not available"));
  it("labels same-day windows as today", () => {
    assert.equal(fmtWindow(w, "2025-01-02T09:00"), "today 14:00–17:00 (avg PM2.5 31.3 µg/m³)");
  });
  it("labels other days as tomorrow", () => {
    assert.match(
      fmtWindow({ ...w, start: "2025-01-03T05:00", end: "2025-01-03T08:00" }, "2025-01-02T22:00"),
      /^tomorrow 05:00–08:00/,
    );
  });
});

describe("sourceBadge", () => {
  it("names Bedrock", () => assert.match(sourceBadge("bedrock"), /^AI-written by Amazon Bedrock/));
  it("names Gemini", () => assert.match(sourceBadge("gemini"), /^AI-written by Google Gemini/));
  it("labels the fallback as offline", () => assert.equal(sourceBadge("fallback"), "Offline rule-based plan"));
});

describe("MODE_LABEL", () => {
  it("covers every backend commute mode", () => {
    const modes = ["car", "two_wheeler", "auto", "bus", "metro", "bicycle", "walk", "wfh"];
    assert.deepEqual(Object.keys(MODE_LABEL).sort(), [...modes].sort());
  });
});
