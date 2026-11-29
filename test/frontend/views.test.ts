import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { air } from "./data.ts";
import { installDom, type Installed } from "./setup.ts";

let env: Installed;
let views: typeof import("../../public/js/views.js");
let dom: typeof import("../../public/js/dom.js");
before(async () => {
  env = installDom();
  dom = await import("../../public/js/dom.js");
  views = await import("../../public/js/views.js");
});
after(() => {
  env.restore();
});

const body = (): string => dom.$("air-body").textContent;

describe("renderAir", () => {
  it("shows place, AQI with visible label, category and advice", () => {
    views.renderAir(air(), "Delhi");
    assert.match(body(), /Delhi · updated 07:00 local time/);
    assert.equal(dom.$("air-body").querySelector(".aqi-num")?.textContent, "US AQI 252");
    assert.equal(dom.$("air-body").querySelector(".aqi-num")?.hasAttribute("aria-label"), false);
    assert.match(body(), /Very Unhealthy/);
    assert.match(body(), /Avoid outdoor exertion\./);
    assert.match(body(), /≈ 6.4 cigarettes\/day/);
  });
  it("shows the mixing-layer height, or n/a when the forecast omits it", () => {
    views.renderAir(air(), "Delhi");
    assert.match(body(), /3\.2 km\/h · 140 m/);
    const base = air();
    views.renderAir(air({ weather: { ...base.weather, boundaryLayerM: null } }), "Delhi");
    assert.match(body(), /3\.2 km\/h · n\/a/);
    assert.doesNotMatch(body(), /null/);
  });
  it("shows the smog banner only when pollution is trapped", () => {
    views.renderAir(air(), "Delhi");
    assert.match(body(), /Smog trap/);
    views.renderAir(air({ smogTrap: false }), "Delhi");
    assert.doesNotMatch(body(), /Smog trap/);
  });
  it("describes the best and worst windows", () => {
    views.renderAir(air(), "Delhi");
    assert.match(body(), /Best time outdoors: today 12:00–14:00/);
    assert.match(body(), /Worst time: tomorrow 18:00–20:00/);
    views.renderAir(air({ windows: { outdoor: null, worst: null } }), "Delhi");
    assert.match(body(), /Best time outdoors: Not available/);
  });
  it("renders the chart and data table, or a notice without forecast", () => {
    views.renderAir(air(), "Delhi");
    assert.ok(dom.$("air-body").querySelector("svg.chart"));
    assert.ok(dom.$("air-body").querySelector("details table"));
    views.renderAir(air({ hourly: [] }), "Delhi");
    assert.match(body(), /No forecast available/);
  });
  it("clamps an out-of-range category level to a valid chip class", () => {
    views.renderAir(air({ category: { level: 9, label: "X", color: "", advice: "" } }), "Delhi");
    assert.ok(dom.$("air-body").querySelector(".chip.aqi-5"));
  });
});

describe("renderPlaces", () => {
  it("lists buttons labelled with the place and reports the choice", () => {
    const picked: string[] = [];
    views.renderPlaces(
      [
        { name: "Delhi", admin1: "Delhi", country: "India", lat: 28.6, lon: 77.2 },
        { name: "Noida", lat: 28.5, lon: 77.4 },
      ],
      (p, label) => picked.push(`${p.name}|${label}`),
    );
    const buttons = [...dom.$("geo-results").querySelectorAll("button")];
    assert.deepEqual(
      buttons.map((b) => b.textContent),
      ["Delhi, Delhi, India", "Noida"],
    );
    buttons[1]?.click();
    assert.deepEqual(picked, ["Noida|Noida"]);
  });
});
