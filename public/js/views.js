// @ts-check
/** Renders the place search results and the "air right now" card (AQI, stats, smog banner, forecast). */
import { buildChart, buildDataTable } from "./chart.js";
import { $, el } from "./dom.js";
import { fmtWindow, hhmm, num } from "./format.js";

/** @typedef {import('./types.js').Air} Air */
/** @typedef {import('./types.js').Place} Place */

/**
 * Render geocoding results as a list of choice buttons.
 * @param {Place[]} results
 * @param {(p: Place, label: string) => void} onPick called when a place is chosen
 * @returns {void}
 */
export function renderPlaces(results, onPick) {
  const frag = document.createDocumentFragment();
  for (const p of results) {
    const label = [p.name, p.admin1, p.country].filter(Boolean).join(", ");
    const btn = el("button", { type: "button", class: "btn" }, label);
    btn.addEventListener("click", () => {
      onPick(p, label);
    });
    frag.append(el("li", {}, btn));
  }
  $("geo-results").replaceChildren(frag);
}

/**
 * Location line, AQI number and category chip.
 * @param {Air} air
 * @param {string} placeName
 * @returns {Node[]}
 */
function airHeadline(air, placeName) {
  const { current: c, category: cat } = air;
  const level = Math.min(5, Math.max(0, cat.level));
  return [
    el("p", { class: "muted" }, `${placeName} · updated ${hhmm(c.time)} local time`),
    el(
      "div",
      { class: "aqi-hero" },
      el("div", { class: "aqi-num" }, el("span", { class: "aqi-cap" }, "US AQI "), c.usAqi),
      el("span", { class: `chip aqi-${level}` }, el("span", { class: "swatch", "aria-hidden": "true" }), cat.label),
    ),
    el("p", {}, cat.advice),
  ];
}

/**
 * Mixing-layer (boundary-layer) height for display; the forecast sometimes omits it.
 * @param {number | null} metres
 * @returns {string}
 */
const mixingLayer = (metres) => (metres === null ? "n/a" : `${num(metres, 0)} m`);

/**
 * PM2.5, cigarette-equivalent and wind/mixing-layer stat tiles.
 * @param {Air} air
 * @returns {HTMLElement}
 */
function airStats(air) {
  const { current: c, weather: w } = air;
  return el(
    "div",
    { class: "stats" },
    el("div", { class: "stat" }, "PM2.5", el("b", {}, `${num(c.pm25)} µg/m³`)),
    el(
      "div",
      { class: "stat" },
      "Equivalent to smoking",
      el("b", {}, `≈ ${num(air.cigarettesPerDay)} cigarettes/day`),
      el("small", { class: "muted" }, "Berkeley Earth rule of thumb: 22 µg/m³ of PM2.5 over 24 h ≈ 1 cigarette."),
    ),
    el(
      "div",
      { class: "stat" },
      "Wind · mixing layer",
      el("b", {}, `${num(w.windKmh)} km/h · ${mixingLayer(w.boundaryLayerM)}`),
    ),
  );
}

/**
 * Warning banner shown when pollution is trapped near the ground.
 * @returns {HTMLElement}
 */
function smogBanner() {
  return el(
    "div",
    { class: "banner" },
    el("h3", {}, "Smog trap: pollution is stuck near the ground"),
    el(
      "p",
      {},
      "Wind is low and the mixing layer is shallow, so pollutants cannot disperse and build up where you breathe. Limit outdoor exertion and keep indoor air clean.",
    ),
  );
}

/**
 * 24-hour chart, its data table and the best/worst outdoor windows.
 * @param {Air} air
 * @returns {(Node | string)[]}
 */
function forecastSection(air) {
  const hasHours = air.hourly.length > 0;
  const now = air.current.time;
  return [
    el("h3", {}, "Next 24 hours of PM2.5"),
    hasHours ? buildChart(air.hourly) : el("p", { class: "muted" }, "No forecast available."),
    hasHours ? buildDataTable(air.hourly) : "",
    el("p", {}, el("strong", {}, "Best time outdoors: "), fmtWindow(air.windows.outdoor, now)),
    el("p", {}, el("strong", {}, "Worst time: "), fmtWindow(air.windows.worst, now)),
  ];
}

/**
 * Render the "air right now" card.
 * @param {Air} air
 * @param {string} placeName
 * @returns {void}
 */
export function renderAir(air, placeName) {
  const frag = document.createDocumentFragment();
  frag.append(...airHeadline(air, placeName), airStats(air));
  if (air.smogTrap) frag.append(smogBanner());
  frag.append(...forecastSection(air));
  $("air-body").replaceChildren(frag);
}
