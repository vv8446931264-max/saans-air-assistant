import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { air } from "./data.ts";
import { installDom, type Installed } from "./setup.ts";

let env: Installed;
let chart: typeof import("../../public/js/chart.js");
before(async () => {
  env = installDom();
  chart = await import("../../public/js/chart.js");
});
after(() => {
  env.restore();
});

describe("buildChart", () => {
  const { hourly } = air();
  it("is a labelled image with title and description", () => {
    const svg = chart.buildChart(hourly);
    assert.equal(svg.getAttribute("role"), "img");
    assert.equal(svg.getAttribute("aria-labelledby"), "chart-title chart-desc");
    assert.match(svg.querySelector("title")?.textContent ?? "", /next 24 hours/);
    assert.match(svg.querySelector("desc")?.textContent ?? "", /µg\/m³, highest around 23:00/);
  });
  it("draws one bar per hour and a label every fourth hour", () => {
    const svg = chart.buildChart(hourly);
    assert.equal(svg.querySelectorAll("rect").length, 24);
    assert.equal(svg.querySelectorAll("text").length, 6);
    assert.ok(svg.querySelector("rect")?.getAttribute("class")?.startsWith("aqi-"));
  });
});

describe("buildDataTable", () => {
  it("lists every hour in a captioned table inside details", () => {
    const details = chart.buildDataTable(air().hourly);
    assert.equal(details.tagName, "DETAILS");
    assert.equal(details.querySelectorAll("tbody tr").length, 24);
    assert.equal(details.querySelectorAll("th[scope=col]").length, 3);
    assert.equal(details.querySelector("caption")?.textContent, "Hourly PM2.5 forecast");
    assert.deepEqual(
      [...(details.querySelector("tbody tr")?.children ?? [])].map((c) => c.textContent),
      ["00:00", "30", "90"],
    );
  });
});
