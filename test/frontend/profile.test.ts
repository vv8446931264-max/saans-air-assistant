import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBody, buildProfile } from "../../public/js/profile.js";
import { planRequest } from "../../src/schemas.ts";

function form(entries: [string, string][]): FormData {
  const fd = new FormData();
  for (const [k, v] of entries) fd.append(k, v);
  return fd;
}

const base: [string, string][] = [
  ["mode", "metro"],
  ["km", "12"],
  ["daysPerWeek", "4"],
  ["roomM2", "18"],
  ["purifierCadr", "250"],
  ["cooking", "png"],
  ["heating", "gas"],
  ["language", "hi"],
];

describe("buildProfile", () => {
  it("maps checkboxes to booleans and parses numbers", () => {
    const fd = form([
      ...base,
      ["household", "children"],
      ["household", "pregnant"],
      ["activities", "cycling"],
      ["activities", "school_run"],
    ]);
    assert.deepEqual(buildProfile(fd), {
      household: { children: true, elderly: false, respiratory: false, pregnant: true },
      commute: { mode: "metro", km: 12, daysPerWeek: 4 },
      home: { roomM2: 18, purifierCadr: 250, cooking: "png", heating: "gas" },
      activities: ["cycling", "school_run"],
    });
  });

  it("defaults to all-false household and no activities", () => {
    const p = buildProfile(form(base)) as { household: Record<string, boolean>; activities: string[] };
    assert.deepEqual(Object.values(p.household), [false, false, false, false]);
    assert.deepEqual(p.activities, []);
  });

  it("parses a blank number as 0", () => {
    const p = buildProfile(form([["km", ""]])) as { commute: { km: number } };
    assert.equal(p.commute.km, 0);
  });
});

describe("buildBody", () => {
  it("combines place, language and profile with exactly the backend keys", () => {
    const body = buildBody(form(base), { lat: 28.61, lon: 77.21 });
    assert.deepEqual(Object.keys(body), ["lat", "lon", "language", "profile"]);
    assert.equal(body.language, "hi");
  });

  it("is accepted by the backend strict planRequest schema", () => {
    const fd = form([...base, ["household", "elderly"], ["activities", "morning_walk"]]);
    const parsed = planRequest.safeParse(buildBody(fd, { lat: 19.07, lon: 72.87 }));
    assert.equal(parsed.success, true, parsed.success ? "" : parsed.error.message);
  });
});
