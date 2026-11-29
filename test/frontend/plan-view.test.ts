import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { planResponse } from "./data.ts";
import { installDom, type Installed } from "./setup.ts";

let env: Installed;
let view: typeof import("../../public/js/plan-view.js");
let dom: typeof import("../../public/js/dom.js");
before(async () => {
  env = installDom();
  dom = await import("../../public/js/dom.js");
  view = await import("../../public/js/plan-view.js");
});
after(() => {
  env.restore();
});

const body = (): HTMLElement => dom.$("plan-body");

describe("renderPlan", () => {
  it("renders headline, summary, routine, hacks and swaps", () => {
    view.renderPlan(planResponse(), "hi");
    assert.equal(body().querySelector("h3")?.textContent, "Keep windows shut");
    assert.equal(body().querySelectorAll("ol.timeline li").length, 1);
    assert.match(body().querySelector("ol.timeline li")?.textContent ?? "", /07:00 Stay indoors/);
    assert.match(body().textContent, /Run the purifier: Close the door Cuts PM2\.5/);
    assert.match(body().textContent, /Take the metro: Saves 14\.4 kg CO2/);
  });
  it("puts lang only on AI-written nodes, not on the container or static headings", () => {
    view.renderPlan(planResponse("bedrock", ["Mask up"]), "hi");
    assert.equal(body().hasAttribute("lang"), false);
    for (const h of body().querySelectorAll("h3")) {
      const expected = h.textContent === "Keep windows shut" ? "hi" : null;
      assert.equal(h.getAttribute("lang"), expected, h.textContent);
    }
    const langs = [...body().querySelectorAll("[lang]")].map((n) => n.tagName);
    assert.deepEqual(langs.sort(), ["H3", "LI", "LI", "LI", "LI", "P"]);
    assert.equal(body().querySelector(".impact-grid [lang]"), null);
    assert.equal(body().querySelector(".badge")?.hasAttribute("lang"), false);
    assert.equal(document.documentElement.lang, "en");
  });
  it("lists alerts only when present", () => {
    view.renderPlan(planResponse(), "en");
    assert.equal(body().querySelector("ul.alerts"), null);
    view.renderPlan(planResponse("bedrock", ["Mask up"]), "en");
    assert.equal(body().querySelector("ul.alerts li")?.textContent, "Mask up");
  });
  it("shows impact cards including windows-open indoor PM2.5", () => {
    view.renderPlan(planResponse(), "en");
    const cards = [...body().querySelectorAll(".impact")].map((c) => c.textContent);
    assert.equal(cards.length, 2);
    assert.match(cards[0] ?? "", /Switch to metro.*saves 14\.4 kg CO₂\/week · 749 kg\/year/);
    assert.match(cards[1] ?? "", /Windows open ≈ 120 µg\/m³/);
    assert.match(cards[1] ?? "", /with a 200 m³\/h purifier ≈ 20 µg\/m³ \(outdoor 140\)/);
  });
  it("falls back to a low-carbon commute card and unknown mode names", () => {
    const r = planResponse();
    r.metrics.commute = [];
    view.renderPlan(r, "en");
    assert.match(body().textContent, /Already low-carbon: about 20 kg CO₂\/week\./);
    r.metrics.commute = [{ mode: "hoverboard", weeklyKgCo2Saved: 1, yearlyKgCo2Saved: 52 }];
    view.renderPlan(r, "en");
    assert.match(body().textContent, /Switch to hoverboard/);
  });
  it("badges each source honestly", () => {
    const badge = (s: "bedrock" | "gemini" | "fallback"): string => {
      view.renderPlan(planResponse(s), "en");
      return body().querySelector(".badge")?.textContent ?? "";
    };
    assert.match(badge("bedrock"), /AI-written by Amazon Bedrock/);
    assert.match(badge("gemini"), /AI-written by Google Gemini/);
    assert.equal(badge("fallback"), "Offline rule-based plan");
  });
});
