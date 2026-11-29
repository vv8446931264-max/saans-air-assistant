import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addHour,
  categorize,
  cigarettesPerDay,
  findWindow,
  isDaytimeWindow,
  isSmogTrap,
  type HourPoint,
} from "../src/aqi.ts";

const hoursFrom = (pm25: number[], date = "2026-01-15", startHour = 0): HourPoint[] =>
  pm25.map((value, i) => ({
    time: `${date}T${String(startHour + i).padStart(2, "0")}:00`,
    pm25: value,
    usAqi: 0,
  }));

describe("categorize", () => {
  const cases: [number, number, string][] = [
    [0, 0, "Good"],
    [50, 0, "Good"],
    [51, 1, "Moderate"],
    [100, 1, "Moderate"],
    [101, 2, "Unhealthy for Sensitive Groups"],
    [150, 2, "Unhealthy for Sensitive Groups"],
    [151, 3, "Unhealthy"],
    [200, 3, "Unhealthy"],
    [201, 4, "Very Unhealthy"],
    [300, 4, "Very Unhealthy"],
    [301, 5, "Hazardous"],
    [500, 5, "Hazardous"],
  ];
  for (const [aqi, level, label] of cases) {
    it(`maps AQI ${aqi} to level ${level} (${label})`, () => {
      const result = categorize(aqi);
      assert.equal(result.level, level);
      assert.equal(result.label, label);
      assert.match(result.color, /^#[0-9a-f]{6}$/);
      assert.ok(result.advice.length > 0);
    });
  }

  it("keeps values beyond the published scale in the open-ended Hazardous band", () => {
    assert.equal(categorize(10_000).label, "Hazardous");
  });

  it("falls back to the cautious Hazardous band for a reading no band matches (NaN)", () => {
    assert.deepEqual(categorize(Number.NaN), categorize(10_000));
    assert.equal(categorize(Number.NaN).level, 5);
  });
});

describe("cigarettesPerDay", () => {
  it("is zero for clean air", () => assert.equal(cigarettesPerDay(0), 0));
  it("maps 22 ug/m3 to exactly one cigarette", () => assert.equal(cigarettesPerDay(22), 1));
  it("clamps negative sensor readings to zero", () => assert.equal(cigarettesPerDay(-5), 0));
  it("rounds to one decimal place", () => {
    assert.equal(cigarettesPerDay(100), 4.5); // 4.545...
    assert.equal(cigarettesPerDay(11), 0.5);
  });
});

describe("isSmogTrap", () => {
  it("is a trap only when wind AND boundary layer are both low", () => {
    assert.equal(isSmogTrap(3, 150), true);
    assert.equal(isSmogTrap(3, 800), false);
    assert.equal(isSmogTrap(15, 150), false);
    assert.equal(isSmogTrap(15, 800), false);
  });
  it("treats exactly 7 km/h wind as not a trap", () => assert.equal(isSmogTrap(7, 100), false));
  it("treats exactly 300 m boundary layer as not a trap", () => assert.equal(isSmogTrap(1, 300), false));
  it("flags values just under both thresholds", () => assert.equal(isSmogTrap(6.9, 299), true));
});

describe("addHour", () => {
  it("adds one hour within a day", () => assert.equal(addHour("2026-01-15T10:00"), "2026-01-15T11:00"));
  it("rolls over midnight", () => assert.equal(addHour("2026-01-15T23:00"), "2026-01-16T00:00"));
  it("rolls over month end", () => assert.equal(addHour("2026-01-31T23:00"), "2026-02-01T00:00"));
  it("rolls over year end", () => assert.equal(addHour("2026-12-31T23:00"), "2027-01-01T00:00"));
  it("respects leap days", () => {
    assert.equal(addHour("2028-02-28T23:00"), "2028-02-29T00:00");
    assert.equal(addHour("2026-02-28T23:00"), "2026-03-01T00:00");
  });
});

describe("isDaytimeWindow", () => {
  it("accepts windows fully inside 06:00-21:00", () => {
    assert.equal(isDaytimeWindow("2026-01-15T06:00", 2), true);
    assert.equal(isDaytimeWindow("2026-01-15T19:00", 2), true);
  });
  it("rejects windows that start before 06:00", () => assert.equal(isDaytimeWindow("2026-01-15T05:00", 2), false));
  it("rejects windows that end after 21:00", () => assert.equal(isDaytimeWindow("2026-01-15T20:00", 2), false));
  it("rejects night-time windows", () => assert.equal(isDaytimeWindow("2026-01-15T00:00", 2), false));
});

describe("findWindow", () => {
  it("finds the cleanest window (min)", () => {
    const hours = hoursFrom([50, 40, 10, 12, 60]);
    assert.deepEqual(findWindow(hours, 2, "min"), { start: "2026-01-15T02:00", end: "2026-01-15T04:00", avgPm25: 11 });
  });

  it("finds the dirtiest window (max)", () => {
    const hours = hoursFrom([50, 40, 10, 12, 60, 90]);
    assert.deepEqual(findWindow(hours, 2, "max"), { start: "2026-01-15T04:00", end: "2026-01-15T06:00", avgPm25: 75 });
  });

  it("keeps the earliest window when averages tie", () => {
    const hours = hoursFrom([20, 20, 20, 20]);
    assert.equal(findWindow(hours, 2, "min")?.start, "2026-01-15T00:00");
    assert.equal(findWindow(hours, 2, "max")?.start, "2026-01-15T00:00");
  });

  it("returns null when the window is larger than the data", () => {
    assert.equal(findWindow(hoursFrom([10, 20]), 3, "min"), null);
    assert.equal(findWindow([], 1, "max"), null);
  });

  it("supports a window the size of the whole series", () => {
    const result = findWindow(hoursFrom([10, 20, 30]), 3, "min");
    assert.deepEqual(result, { start: "2026-01-15T00:00", end: "2026-01-15T03:00", avgPm25: 20 });
  });

  it("sets end to the last hour plus one hour, across midnight", () => {
    const hours = hoursFrom([5, 5], "2026-01-15", 22);
    assert.equal(findWindow(hours, 2, "min")?.end, "2026-01-16T00:00");
  });

  it("rounds the average to one decimal", () => {
    assert.equal(findWindow(hoursFrom([10, 11, 11]), 3, "min")?.avgPm25, 10.7);
  });

  it("excludes windows rejected by the allow filter (night hours)", () => {
    // Very clean at 02:00-04:00, moderately clean in the afternoon.
    const pm25 = Array.from({ length: 24 }, (_, h) => (h === 2 || h === 3 ? 1 : h === 14 || h === 15 ? 30 : 100));
    const hours = hoursFrom(pm25);
    assert.equal(findWindow(hours, 2, "min")?.start, "2026-01-15T02:00");
    assert.equal(findWindow(hours, 2, "min", isDaytimeWindow)?.start, "2026-01-15T14:00");
  });

  it("returns null when the filter rejects every window", () => {
    assert.equal(
      findWindow(hoursFrom([1, 2, 3]), 2, "min", () => false),
      null,
    );
  });
});
