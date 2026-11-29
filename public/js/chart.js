// @ts-check
/** Hourly PM2.5 forecast as an inline SVG bar chart, plus its data-table text alternative. */
import { el, svg } from "./dom.js";
import { hhmm, levelOf, num } from "./format.js";

/** @typedef {import('./types.js').Hour} Hour */

const CHART = { barW: 10, gap: 2, plotH: 90, top: 6 };

/**
 * Inline SVG bar chart of hourly PM2.5, named and described for assistive technology.
 * @param {Hour[]} hourly non-empty forecast
 * @returns {SVGElement}
 */
export function buildChart(hourly) {
  const { barW, gap, plotH, top } = CHART;
  const max = Math.max(1, ...hourly.map((h) => h.pm25));
  const base = top + plotH;
  const width = hourly.length * (barW + gap);
  const peak = hourly.reduce((a, b) => (b.pm25 > a.pm25 ? b : a), /** @type {Hour} */ (hourly[0]));
  const low = Math.min(...hourly.map((h) => h.pm25));
  const desc = `From ${num(low)} to ${num(peak.pm25)} µg/m³, highest around ${hhmm(peak.time)}. A data table follows.`;
  const chart = svg(
    "svg",
    {
      class: "chart",
      viewBox: `0 0 ${width} ${base + 16}`,
      role: "img",
      "aria-labelledby": "chart-title chart-desc",
    },
    svg("title", { id: "chart-title" }, `Hourly PM2.5 for the next ${hourly.length} hours`),
    svg("desc", { id: "chart-desc" }, desc),
  );
  hourly.forEach((h, i) => {
    const height = Math.max(1, (h.pm25 / max) * plotH);
    const x = i * (barW + gap);
    chart.append(svg("rect", { class: `aqi-${levelOf(h.usAqi)}`, x, y: base - height, width: barW, height }));
    if (i % 4 === 0) chart.append(svg("text", { x, y: base + 11 }, hhmm(h.time)));
  });
  chart.append(svg("line", { x1: 0, x2: width, y1: base, y2: base }));
  return chart;
}

/**
 * Collapsible text alternative to the chart.
 * @param {Hour[]} hourly
 * @returns {HTMLElement}
 */
export function buildDataTable(hourly) {
  const rows = hourly.map((h) =>
    el("tr", {}, el("td", {}, hhmm(h.time)), el("td", {}, num(h.pm25)), el("td", {}, h.usAqi)),
  );
  const head = el("tr", {}, ...["Time", "PM2.5 (µg/m³)", "US AQI"].map((t) => el("th", { scope: "col" }, t)));
  const table = el(
    "table",
    {},
    el("caption", { class: "vh" }, "Hourly PM2.5 forecast"),
    el("thead", {}, head),
    el("tbody", {}, ...rows),
  );
  return el("details", {}, el("summary", {}, "Show data table"), table);
}
