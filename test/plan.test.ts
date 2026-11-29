import assert from "node:assert/strict";
import { after, before, describe, it, mock, type TestContext } from "node:test";
import { commuteImpact, indoorScenarios } from "../src/impact.ts";
import { aiPlanSchema } from "../src/schemas.ts";
import { aiPlan, airReport, profile } from "./fixtures.ts";

// gemini.ts reads its configuration at module load, so set the env first and import dynamically.
process.env.GEMINI_API_KEY = "test-key";
delete process.env.VERTEX_PROJECT;
const { buildPlanPrompt } = await import("../src/prompts.ts");
const { computeMetrics } = await import("../src/metrics.ts");
const { fallbackPlan } = await import("../src/fallback.ts");
const { generatePlan } = await import("../src/plan.ts");

describe("computeMetrics", () => {
  it("combines indoor scenarios and commute swaps consistently with impact.ts", () => {
    const p = profile({
      commute: { mode: "car", km: 12, daysPerWeek: 5 },
      home: { roomM2: 20, purifierCadr: 0, cooking: "lpg", heating: "none" },
    });
    const air = airReport();
    const metrics = computeMetrics(air, p);
    const commute = commuteImpact("car", 12, 5);
    assert.deepEqual(metrics.indoor, indoorScenarios(air.current.pm25, 20, 0));
    assert.deepEqual(metrics.commute, commute.swaps);
    assert.equal(metrics.currentCommuteWeeklyKgCo2, 18);
  });
});

describe("buildPlanPrompt", () => {
  const p = profile({ activities: ["morning_walk", "cycling"] });
  const air = airReport();
  const prompt = buildPlanPrompt(air, p, computeMetrics(air, p), "hi");

  it("wraps the facts in <data> tags", () => {
    assert.match(prompt, /^<data>\{.*\}<\/data>/s);
  });

  it("names the target language", () => {
    assert.match(prompt, /Respond in Hindi/);
    assert.match(buildPlanPrompt(air, p, computeMetrics(air, p), "en"), /Respond in English/);
  });

  it("excludes the bulky hourly series and the exact location", () => {
    const data = prompt.slice(prompt.indexOf("<data>") + 6, prompt.indexOf("</data>"));
    const facts = JSON.parse(data) as { air: Record<string, unknown> };
    assert.equal("hourly" in facts.air, false);
    assert.equal("location" in facts.air, false);
    assert.ok(prompt.length < 4_000);
  });

  it("includes the household's activities and the key air figures", () => {
    assert.match(prompt, /morning_walk, cycling/);
    assert.match(prompt, /"pm25":140/);
  });

  it("falls back to errands when no activities are selected", () => {
    const none = profile({ activities: [] });
    assert.match(buildPlanPrompt(air, none, computeMetrics(air, none), "en"), /\(errands\)/);
  });
});

describe("fallbackPlan", () => {
  const p = profile();
  const air = airReport();
  const metrics = computeMetrics(air, p);

  it("always produces a plan that passes the AI schema", () => {
    assert.doesNotThrow(() => aiPlanSchema.parse(fallbackPlan(air, p, metrics)));
    const noWindows = airReport({ windows: { outdoor: null, worst: null } });
    assert.doesNotThrow(() => aiPlanSchema.parse(fallbackPlan(noWindows, p, computeMetrics(noWindows, p))));
  });

  it("sorts the routine chronologically", () => {
    const times = fallbackPlan(air, p, metrics).routine.map((r) => r.time);
    assert.deepEqual(times, [...times].sort());
  });

  it("schedules outdoor time in the clean window and indoor time in the worst window", () => {
    const routine = fallbackPlan(air, p, metrics).routine;
    assert.ok(routine.some((r) => r.time === "12:00" && /outdoor/i.test(r.action)));
    assert.ok(routine.some((r) => r.time === "18:00" && /indoors/i.test(r.action)));
  });

  it("copes when no clean or worst window exists", () => {
    const noWindows = airReport({ windows: { outdoor: null, worst: null } });
    const routine = fallbackPlan(noWindows, p, computeMetrics(noWindows, p)).routine;
    assert.equal(routine.length, 2);
  });

  it("raises alerts only when a vulnerable household member is present", () => {
    assert.deepEqual(fallbackPlan(air, p, metrics).alerts, []);
    const withChild = profile({ household: { children: true, elderly: false, respiratory: true, pregnant: false } });
    const alerts = fallbackPlan(air, withChild, computeMetrics(air, withChild)).alerts;
    assert.equal(alerts.length, 1);
    const [alert] = alerts;
    assert.ok(alert, "expected one alert");
    assert.match(alert, /children, respiratory/);
  });

  it("only mentions the smog trap when one is detected", () => {
    assert.match(fallbackPlan(air, p, metrics).summary, /boundary layer/);
    const calm = airReport({ smogTrap: false });
    assert.doesNotMatch(fallbackPlan(calm, p, computeMetrics(calm, p)).summary, /boundary layer/);
  });

  it("keeps the routine sorted and valid when windows are missing", () => {
    const noWindows = airReport({ windows: { outdoor: null, worst: null } });
    const plan = fallbackPlan(noWindows, p, computeMetrics(noWindows, p));
    const times = plan.routine.map((r) => r.time);
    assert.deepEqual(times, [...times].sort());
    assert.doesNotThrow(() => aiPlanSchema.parse(plan));
  });

  it("offers only the community alternative when there are no commute swaps", () => {
    const wfh = profile({ commute: { mode: "wfh", km: 0, daysPerWeek: 0 } });
    const { alternatives } = fallbackPlan(air, wfh, computeMetrics(air, wfh));
    assert.equal(alternatives.length, 1);
    const [alternative] = alternatives;
    assert.ok(alternative, "expected one alternative");
    assert.match(alternative.swap, /burn/i);
  });

  it("alerts name every vulnerable member", () => {
    const all = profile({ household: { children: true, elderly: true, respiratory: true, pregnant: true } });
    const [alert] = fallbackPlan(air, all, computeMetrics(air, all)).alerts;
    assert.ok(alert, "expected an alert");
    assert.match(alert, /children, elderly, respiratory, pregnant/);
  });

  it("adds one routine step per activity inside the clean window", () => {
    const active = profile({ activities: ["morning_walk", "cycling"] });
    const routine = fallbackPlan(air, active, computeMetrics(air, active)).routine;
    const steps = routine.filter((r) => /^Schedule your/.test(r.action));
    assert.equal(steps.length, 2);
    assert.ok(steps.every((r) => r.time === "12:00"));
    assert.doesNotThrow(() => aiPlanSchema.parse(fallbackPlan(air, active, computeMetrics(air, active))));
  });

  it("suggests cooking and heating fuel swaps only for polluting fuels", () => {
    const smoky = profile({ home: { roomM2: 12, purifierCadr: 0, cooking: "biomass", heating: "coal_wood" } });
    const { alternatives } = fallbackPlan(air, smoky, computeMetrics(air, smoky));
    assert.ok(alternatives.some((a) => /LPG, PNG or induction/.test(a.swap)));
    assert.ok(alternatives.some((a) => /coal, wood or kerosene/.test(a.swap)));
    assert.ok(alternatives.some((a) => /burn/i.test(a.swap)));
    assert.ok(alternatives.length <= 5);
    const clean = fallbackPlan(air, p, metrics).alternatives;
    assert.ok(!clean.some((a) => /LPG, PNG|coal, wood/.test(a.swap)));
    const kerosene = profile({ home: { roomM2: 12, purifierCadr: 0, cooking: "lpg", heating: "kerosene" } });
    assert.ok(
      fallbackPlan(air, kerosene, computeMetrics(air, kerosene)).alternatives.some((a) => /kerosene/.test(a.swap)),
    );
  });

  it("phrases the purifier hack conditionally when the household has none", () => {
    const none = profile({ home: { roomM2: 12, purifierCadr: 0, cooking: "lpg", heating: "none" } });
    const hacks = fallbackPlan(air, none, computeMetrics(air, none)).indoorHacks;
    assert.ok(hacks.some((h) => /If you buy or build one \(a DIY box fan \+ MERV-13 filter works too\)/.test(h.how)));
    const owned = profile({ home: { roomM2: 12, purifierCadr: 300, cooking: "lpg", heating: "none" } });
    const ownedHacks = fallbackPlan(air, owned, computeMetrics(air, owned)).indoorHacks;
    assert.ok(!ownedHacks.some((h) => /If you buy or build/.test(h.how)));
  });

  it("lists commute swaps with their quantified saving", () => {
    const { alternatives } = fallbackPlan(air, p, metrics);
    assert.ok(alternatives.some((a) => /metro/.test(a.swap) && /14\.4 kg/.test(a.impact)));
    assert.ok(alternatives.length <= 5);
  });
});

describe("generatePlan (Gemini mocked)", () => {
  let n = 0;
  /** Distinct profile per test so the 30-minute plan cache never masks a call. */
  const uniqueProfile = () => profile({ home: { roomM2: 10 + ++n, purifierCadr: 0, cooking: "lpg", heating: "none" } });
  const geminiReply = (text: string) => Response.json({ candidates: [{ content: { parts: [{ text }] } }] });

  before(() => {
    mock.method(console, "warn", () => {}); // silence the expected fallback warnings
  });
  after(() => mock.restoreAll());

  function mockFetch(t: TestContext, respond: (call: number) => Response) {
    const calls: { url: string; init: RequestInit }[] = [];
    t.mock.method(globalThis, "fetch", async (url: string | URL, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return respond(calls.length);
    });
    return calls;
  }

  it("returns the Gemini plan, calling the Google endpoint with the key in a header", async (t) => {
    const calls = mockFetch(t, () => geminiReply(JSON.stringify(aiPlan())));
    const result = await generatePlan(airReport(), uniqueProfile(), "en");
    assert.equal(result.source, "gemini");
    assert.deepEqual(result.plan, aiPlan());
    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.ok(call, "expected one call");
    assert.equal(new URL(call.url).host, "generativelanguage.googleapis.com");
    assert.ok(!call.url.includes("test-key"), "API key must not appear in the URL");
    assert.equal((call.init.headers as Record<string, string>)["x-goog-api-key"], "test-key");
    const sent = JSON.parse(String(call.init.body)) as { generationConfig: Record<string, unknown> };
    assert.ok("responseJsonSchema" in sent.generationConfig);
    assert.equal(sent.generationConfig.responseMimeType, "application/json");
  });

  it("serves a repeated identical request from the plan cache", async (t) => {
    const calls = mockFetch(t, () => geminiReply(JSON.stringify(aiPlan())));
    const p = uniqueProfile();
    await generatePlan(airReport(), p, "en");
    const again = await generatePlan(airReport(), p, "en");
    assert.equal(again.source, "gemini");
    assert.equal(calls.length, 1);
  });

  it("falls back when Gemini returns malformed JSON", async (t) => {
    mockFetch(t, () => geminiReply("this is not json {"));
    const result = await generatePlan(airReport(), uniqueProfile(), "en");
    assert.equal(result.source, "fallback");
    assert.doesNotThrow(() => aiPlanSchema.parse(result.plan));
  });

  it("falls back when Gemini returns JSON that violates the schema", async (t) => {
    mockFetch(t, () => geminiReply(JSON.stringify({ ...aiPlan(), routine: [] })));
    const result = await generatePlan(airReport(), uniqueProfile(), "en");
    assert.equal(result.source, "fallback");
    assert.doesNotThrow(() => aiPlanSchema.parse(result.plan));
  });

  it("falls back immediately on a non-transient HTTP error", async (t) => {
    const calls = mockFetch(t, () => new Response("bad request", { status: 400 }));
    const result = await generatePlan(airReport(), uniqueProfile(), "en");
    assert.equal(result.source, "fallback");
    assert.equal(calls.length, 1);
  });

  it("retries transient HTTP 503 errors and uses the eventual answer", async (t) => {
    const calls = mockFetch(t, (call) =>
      call === 1 ? new Response("busy", { status: 503 }) : geminiReply(JSON.stringify(aiPlan())),
    );
    const result = await generatePlan(airReport(), uniqueProfile(), "en");
    assert.equal(calls.length, 2);
    assert.equal(result.source, "gemini");
  });

  it("does not cache a failed AI plan: the next request tries Gemini again", async (t) => {
    const p = uniqueProfile();
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => {
      calls++;
      return calls === 1 ? geminiReply("garbage") : geminiReply(JSON.stringify(aiPlan()));
    });
    assert.equal((await generatePlan(airReport(), p, "en")).source, "fallback");
    assert.equal((await generatePlan(airReport(), p, "en")).source, "gemini");
  });

  it("includes metrics and the air report in the result", async (t) => {
    mockFetch(t, () => geminiReply(JSON.stringify(aiPlan())));
    const result = await generatePlan(airReport(), uniqueProfile(), "en");
    assert.equal(result.air.current.usAqi, 252);
    assert.ok(result.metrics.indoor.withPurifier < result.metrics.indoor.closedNoPurifier);
  });
});
