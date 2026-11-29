import assert from "node:assert/strict";
import { after, before, describe, it, mock } from "node:test";
import { air, planResponse } from "./data.ts";
import { installDom, type Installed } from "./setup.ts";

let env: Installed;
let dom: typeof import("../../public/js/dom.js");
let failPlan = false;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function route(input: string | URL | Request): Response {
  const url = String(input);
  if (url.startsWith("/api/air")) return json(air());
  if (url.startsWith("/api/geocode")) {
    return json({ results: [{ name: "Noida", admin1: "Uttar Pradesh", country: "India", lat: 28.5, lon: 77.4 }] });
  }
  if (url.startsWith("/api/plan"))
    return failPlan ? json({ error: "Plan unavailable" }, 500) : json(planResponse("gemini"));
  if (url.startsWith("/api/ask")) return new Response("Yes, ", { status: 200 });
  return json({ error: "not found" }, 404);
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(check(), "condition not met in time");
}

const submit = (id: string): void => {
  dom.$(id).dispatchEvent(new window.Event("submit", { cancelable: true, bubbles: true }));
};

before(async () => {
  env = installDom();
  mock.method(globalThis, "fetch", (input: string | URL | Request) => Promise.resolve(route(input)));
  dom = await import("../../public/js/dom.js");
  await import("../../public/js/main.js");
});
after(() => {
  mock.restoreAll();
  env.restore();
});

describe("page smoke test", () => {
  it("loads Delhi air on start and announces it in the status line", async () => {
    await until(() => dom.$("air").getAttribute("aria-busy") === "false");
    assert.equal(dom.$("air-body").querySelector(".aqi-num")?.textContent, "US AQI 252");
    assert.equal(dom.$("search-status").textContent, "Air quality updated for Delhi");
    assert.equal(dom.$("air").hasAttribute("aria-live"), false);
  });

  it("searches a place, moves focus to the air heading and loads its air", async () => {
    (dom.$("q") as HTMLInputElement).value = "Noida";
    submit("search-form");
    await until(() => dom.$("geo-results").querySelector("button") !== null);
    assert.match(dom.$("search-status").textContent, /1 place\(s\) found/);
    dom.$("geo-results").querySelector("button")?.click();
    assert.equal(document.activeElement?.id, "air-h");
    await until(() => dom.$("search-status").textContent === "Air quality updated for Noida");
  });

  it("reports an unsupported geolocation", () => {
    dom.$("geo-btn").click();
    assert.match(dom.$("error").textContent, /does not support location/);
  });

  it("uses the browser position when available and reports denial", async () => {
    let ok = true;
    const geolocation = {
      getCurrentPosition: (yes: (p: unknown) => void, no: () => void) => {
        if (ok) yes({ coords: { latitude: 1, longitude: 2 } });
        else no();
      },
    };
    Object.defineProperty(window.navigator, "geolocation", { value: geolocation, configurable: true });
    dom.$("geo-btn").click();
    await until(() => dom.$("search-status").textContent === "Air quality updated for Your location");
    ok = false;
    dom.$("geo-btn").click();
    assert.match(dom.$("error").textContent, /Location access was denied/);
  });

  it("generates the plan, renders it and focuses its heading", async () => {
    submit("profile-form");
    await until(() => dom.$("plan-body").querySelector("h3") !== null);
    await until(() => dom.$("plan").getAttribute("aria-busy") === "false");
    assert.equal(dom.$("plan").hidden, false);
    assert.equal(document.activeElement?.id, "plan-h");
    assert.equal(document.documentElement.lang, "en");
    assert.match(dom.$("plan-body").textContent, /Keep windows shut/);
    assert.match(dom.$("plan-body").textContent, /AI-written by Google Gemini/);
  });

  it("hides the plan and shows the error when the plan request fails", async () => {
    failPlan = true;
    submit("profile-form");
    await until(() => dom.$("error").textContent === "Plan unavailable");
    assert.equal(dom.$("plan").hidden, true);
    failPlan = false;
  });

  it("fills the question box from a quick-question chip", () => {
    const chips = document.querySelectorAll<HTMLButtonElement>("[data-q]");
    assert.equal(chips.length, 3);
    chips[1]?.click();
    assert.equal((dom.$("question") as HTMLTextAreaElement).value, chips[1]?.textContent);
    assert.equal(document.activeElement?.id, "question");
  });

  it("streams the answer and announces it once streaming ends", async () => {
    submit("ask-form");
    assert.equal(dom.$("ask-out").getAttribute("aria-busy"), "true");
    await until(() => dom.$("ask-out").getAttribute("aria-busy") === "false");
    assert.equal(dom.$("ask-out").textContent, "Yes, ");
    assert.equal(dom.$("ask-out").lang, "en");
  });

  it("surfaces a search failure", async () => {
    const original = globalThis.fetch;
    mock.method(globalThis, "fetch", () => Promise.resolve(json({ error: "Geocoder down" }, 503)));
    submit("search-form");
    await until(() => dom.$("error").textContent === "Geocoder down");
    assert.equal(dom.$("q").getAttribute("aria-invalid"), "true");
    globalThis.fetch = original;
  });
});
