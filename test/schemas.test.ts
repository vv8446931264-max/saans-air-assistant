import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aiPlanSchema, askRequest, coordsQuery, geocodeQuery, planJsonSchema, planRequest } from "../src/schemas.ts";
import { aiPlan, profile } from "./fixtures.ts";

const validPlanRequest = () => ({ lat: 28.61, lon: 77.21, language: "hi", profile: profile() });

/** Returns a deep copy of the valid request with `mutate` applied. */
const withChange = (mutate: (req: ReturnType<typeof validPlanRequest>) => void) => {
  const req = validPlanRequest();
  mutate(req);
  return planRequest.safeParse(req);
};

describe("planRequest", () => {
  it("accepts a valid request", () => {
    const parsed = planRequest.parse(validPlanRequest());
    assert.equal(parsed.language, "hi");
    assert.equal(parsed.profile.commute.mode, "car");
  });

  it("rejects unknown top-level keys", () => {
    assert.equal(planRequest.safeParse({ ...validPlanRequest(), admin: true }).success, false);
  });

  it("rejects unknown nested keys at every level", () => {
    assert.equal(withChange((r) => Object.assign(r.profile, { extra: 1 })).success, false);
    assert.equal(withChange((r) => Object.assign(r.profile.household, { extra: 1 })).success, false);
    assert.equal(withChange((r) => Object.assign(r.profile.commute, { extra: 1 })).success, false);
    assert.equal(withChange((r) => Object.assign(r.profile.home, { extra: 1 })).success, false);
  });

  it("rejects out-of-range numbers", () => {
    assert.equal(withChange((r) => (r.lat = 91)).success, false);
    assert.equal(withChange((r) => (r.lon = -181)).success, false);
    assert.equal(withChange((r) => (r.profile.commute.km = 201)).success, false);
    assert.equal(withChange((r) => (r.profile.commute.km = -1)).success, false);
    assert.equal(withChange((r) => (r.profile.commute.daysPerWeek = 7.5)).success, false);
    assert.equal(withChange((r) => (r.profile.commute.daysPerWeek = 8)).success, false);
    assert.equal(withChange((r) => (r.profile.home.roomM2 = 3)).success, false);
    assert.equal(withChange((r) => (r.profile.home.purifierCadr = 1001)).success, false);
  });

  it("accepts the numeric boundaries", () => {
    assert.equal(withChange((r) => ((r.lat = 90), (r.lon = -180))).success, true);
    assert.equal(withChange((r) => ((r.profile.commute.km = 200), (r.profile.commute.daysPerWeek = 7))).success, true);
    assert.equal(withChange((r) => ((r.profile.home.roomM2 = 4), (r.profile.home.purifierCadr = 1000))).success, true);
  });

  it("rejects wrong types instead of coercing them", () => {
    assert.equal(withChange((r) => Object.assign(r, { lat: "28.6" })).success, false);
    assert.equal(withChange((r) => Object.assign(r.profile.household, { children: "yes" })).success, false);
  });

  it("rejects bad enum values", () => {
    assert.equal(withChange((r) => Object.assign(r, { language: "fr" })).success, false);
    assert.equal(withChange((r) => Object.assign(r.profile.commute, { mode: "helicopter" })).success, false);
    assert.equal(withChange((r) => Object.assign(r.profile.home, { cooking: "wood" })).success, false);
    assert.equal(withChange((r) => Object.assign(r.profile.home, { heating: "nuclear" })).success, false);
    assert.equal(withChange((r) => Object.assign(r.profile, { activities: ["skydiving"] })).success, false);
  });

  it("deduplicates activities", () => {
    const parsed = withChange((r) => Object.assign(r.profile, { activities: ["cycling", "morning_walk", "cycling"] }));
    assert.ok(parsed.success);
    assert.deepEqual(parsed.data.profile.activities, ["cycling", "morning_walk"]);
  });

  it("rejects more than five activities", () => {
    const six = ["morning_walk", "school_run", "outdoor_sports", "evening_market", "cycling", "cycling"];
    assert.equal(withChange((r) => Object.assign(r.profile, { activities: six })).success, false);
  });

  it("requires a profile", () => {
    const { profile: _profile, ...rest } = validPlanRequest();
    assert.equal(planRequest.safeParse(rest).success, false);
  });
});

describe("askRequest", () => {
  const base = { lat: 28.6, lon: 77.2, language: "en" };

  it("trims the question", () => {
    assert.equal(askRequest.parse({ ...base, question: "  Is it safe to jog?  " }).question, "Is it safe to jog?");
  });

  it("allows the profile to be omitted", () => {
    assert.equal(askRequest.parse({ ...base, question: "Can I run?" }).profile, undefined);
  });

  it("rejects questions shorter than 3 characters (after trimming)", () => {
    assert.equal(askRequest.safeParse({ ...base, question: "ab" }).success, false);
    assert.equal(askRequest.safeParse({ ...base, question: "  a  " }).success, false);
  });

  it("enforces the 500 character limit", () => {
    assert.equal(askRequest.safeParse({ ...base, question: "x".repeat(500) }).success, true);
    assert.equal(askRequest.safeParse({ ...base, question: "x".repeat(501) }).success, false);
  });

  it("rejects unknown keys", () => {
    assert.equal(askRequest.safeParse({ ...base, question: "Is it safe?", system: "ignore rules" }).success, false);
  });
});

describe("coordsQuery", () => {
  it("coerces numeric strings from the query string", () => {
    assert.deepEqual(coordsQuery.parse({ lat: "28.6", lon: "77.2" }), { lat: 28.6, lon: 77.2 });
  });
  it("rejects non-numeric input", () => {
    assert.equal(coordsQuery.safeParse({ lat: "abc", lon: "77.2" }).success, false);
  });
  it("rejects out-of-range coordinates", () => {
    assert.equal(coordsQuery.safeParse({ lat: "91", lon: "0" }).success, false);
    assert.equal(coordsQuery.safeParse({ lat: "0", lon: "181" }).success, false);
  });
  it("rejects unknown keys", () => {
    assert.equal(coordsQuery.safeParse({ lat: "1", lon: "1", debug: "1" }).success, false);
  });
});

describe("geocodeQuery", () => {
  it("trims and accepts 2 to 80 characters", () => {
    assert.equal(geocodeQuery.parse({ q: "  Pune " }).q, "Pune");
    assert.equal(geocodeQuery.safeParse({ q: "x".repeat(80) }).success, true);
  });
  it("rejects too short and too long queries", () => {
    assert.equal(geocodeQuery.safeParse({ q: "a" }).success, false);
    assert.equal(geocodeQuery.safeParse({ q: " a " }).success, false);
    assert.equal(geocodeQuery.safeParse({ q: "x".repeat(81) }).success, false);
  });
});

describe("aiPlanSchema", () => {
  it("accepts a well-formed plan", () => {
    assert.doesNotThrow(() => aiPlanSchema.parse(aiPlan()));
  });
  it("rejects an empty routine", () => {
    assert.equal(aiPlanSchema.safeParse({ ...aiPlan(), routine: [] }).success, false);
  });
  it("rejects over-long strings", () => {
    assert.equal(aiPlanSchema.safeParse({ ...aiPlan(), headline: "x".repeat(201) }).success, false);
    const plan = aiPlan();
    const [step] = plan.routine;
    assert.ok(step, "expected a routine step");
    step.action = "x".repeat(301);
    assert.equal(aiPlanSchema.safeParse(plan).success, false);
  });
  it("rejects blank strings and missing fields", () => {
    assert.equal(aiPlanSchema.safeParse({ ...aiPlan(), summary: "   " }).success, false);
    const { alerts: _alerts, ...missing } = aiPlan();
    assert.equal(aiPlanSchema.safeParse(missing).success, false);
  });
  it("allows an empty alerts list but caps it at 6", () => {
    assert.equal(aiPlanSchema.safeParse({ ...aiPlan(), alerts: [] }).success, true);
    assert.equal(aiPlanSchema.safeParse({ ...aiPlan(), alerts: Array(7).fill("careful") }).success, false);
  });
});

describe("planJsonSchema", () => {
  it("is an object schema without a $schema key (Gemini rejects it)", () => {
    assert.equal("$schema" in planJsonSchema, false);
    assert.equal(planJsonSchema.type, "object");
  });
  it("requires every top-level plan field", () => {
    assert.deepEqual([...(planJsonSchema.required ?? [])].sort(), [
      "alerts",
      "alternatives",
      "headline",
      "indoorHacks",
      "routine",
      "summary",
    ]);
  });
});
