// @ts-check
import { buildChart, buildDataTable } from "./chart.js";
import { $, el } from "./dom.js";
import { fmtWindow, hhmm, MODE_LABEL, num, sourceBadge } from "./format.js";

/** @typedef {import('./types.js').Air} Air */
/** @typedef {import('./types.js').Place} Place */
/** @typedef {import('./types.js').PlanResponse} PlanResponse */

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
    btn.addEventListener("click", () => onPick(p, label));
    frag.append(el("li", {}, btn));
  }
  $("geo-results").replaceChildren(frag);
}

/**
 * Render the "air right now" card.
 * @param {Air} air
 * @param {string} placeName
 * @returns {void}
 */
export function renderAir(air, placeName) {
  const { current: c, category: cat, weather: w } = air;
  const level = Math.min(5, Math.max(0, cat.level));
  const hasHours = air.hourly.length > 0;
  const frag = document.createDocumentFragment();
  frag.append(
    el("p", { class: "muted" }, `${placeName} · updated ${hhmm(c.time)} local time`),
    el(
      "div",
      { class: "aqi-hero" },
      el("div", { class: "aqi-num", "aria-label": `US AQI ${c.usAqi}` }, c.usAqi),
      el("span", { class: `chip aqi-${level}` }, el("span", { class: "swatch", "aria-hidden": "true" }), cat.label),
    ),
    el("p", {}, cat.advice),
    el(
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
        el("b", {}, `${num(w.windKmh)} km/h · ${num(w.boundaryLayerM, 0)} m`),
      ),
    ),
  );
  if (air.smogTrap) {
    frag.append(
      el(
        "div",
        { class: "banner" },
        el("h3", {}, "Smog trap: pollution is stuck near the ground"),
        el(
          "p",
          {},
          "Wind is low and the mixing layer is shallow, so pollutants cannot disperse and build up where you breathe. Limit outdoor exertion and keep indoor air clean.",
        ),
      ),
    );
  }
  frag.append(
    el("h3", {}, "Next 24 hours of PM2.5"),
    hasHours ? buildChart(air.hourly) : el("p", { class: "muted" }, "No forecast available."),
    hasHours ? buildDataTable(air.hourly) : "",
    el("p", {}, el("strong", {}, "Best time outdoors: "), fmtWindow(air.windows.outdoor, c.time)),
    el("p", {}, el("strong", {}, "Worst time: "), fmtWindow(air.windows.worst, c.time)),
  );
  $("air-body").replaceChildren(frag);
}

/**
 * Cards summarising commute CO2 savings and indoor air.
 * @param {PlanResponse['metrics']} m
 * @returns {HTMLElement}
 */
export function buildImpact(m) {
  const { indoor } = m;
  const card = (/** @type {string} */ title, /** @type {string} */ text) =>
    el("div", { class: "impact" }, el("strong", {}, title), el("p", {}, text));
  const cards = m.commute.map((c) =>
    card(
      `Switch to ${MODE_LABEL[c.mode] ?? c.mode}`,
      `saves ${num(c.weeklyKgCo2Saved)} kg CO₂/week · ${num(c.yearlyKgCo2Saved, 0)} kg/year`,
    ),
  );
  if (!cards.length) {
    cards.push(card("Commute", `Already low-carbon: about ${num(m.currentCommuteWeeklyKgCo2)} kg CO₂/week.`));
  }
  cards.push(
    card(
      "Indoor air",
      `Closed room, no purifier ≈ ${num(indoor.closedNoPurifier)} µg/m³ → with a ${num(indoor.purifierCadr, 0)} m³/h purifier ≈ ${num(indoor.withPurifier)} µg/m³ (outdoor ${num(indoor.outdoorPm25)}).`,
    ),
  );
  return el("div", { class: "impact-grid" }, ...cards);
}

/**
 * Render the personalised plan; AI text is tagged with the plan language.
 * @param {PlanResponse} r
 * @param {string} lang BCP 47 code of the language the plan was written in
 * @returns {void}
 */
export function renderPlan(r, lang) {
  const { plan } = r;
  const frag = document.createDocumentFragment();
  frag.append(
    el("span", { class: "badge" }, sourceBadge(r.source)),
    el("h3", {}, plan.headline),
    el("p", {}, plan.summary),
  );
  if (plan.alerts.length) {
    frag.append(
      el("h3", {}, "Alerts for your household"),
      el("ul", { class: "alerts" }, ...plan.alerts.map((a) => el("li", {}, a))),
    );
  }
  frag.append(
    el("h3", {}, "Your day"),
    el(
      "ol",
      { class: "timeline" },
      ...plan.routine.map((s) =>
        el(
          "li",
          {},
          el("span", { class: "t" }, s.time),
          " ",
          el("strong", {}, s.action),
          el("br"),
          el("span", { class: "muted" }, s.why),
        ),
      ),
    ),
    el("h3", {}, "Clean your indoor air"),
    el(
      "ul",
      {},
      ...plan.indoorHacks.map((h) => el("li", {}, el("strong", {}, h.title), ": ", h.how, " ", el("em", {}, h.impact))),
    ),
    el("h3", {}, "Sustainable swaps"),
    el("ul", {}, ...plan.alternatives.map((a) => el("li", {}, el("strong", {}, a.swap), ": ", a.impact))),
    el("h3", {}, "Your impact in numbers"),
    buildImpact(r.metrics),
  );
  $("plan-body").lang = lang;
  $("plan-body").replaceChildren(frag);
}
