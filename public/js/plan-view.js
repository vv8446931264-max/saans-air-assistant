// @ts-check
/** Renders the personalised plan: intro, timed routine, indoor hacks, swaps and the impact cards. */
import { $, el } from "./dom.js";
import { MODE_LABEL, num, sourceBadge } from "./format.js";

/** @typedef {import('./types.js').PlanResponse} PlanResponse */

/**
 * One impact card: a bold title over a sentence.
 * @param {string} title
 * @param {string} text
 * @returns {HTMLElement}
 */
const card = (title, text) => el("div", { class: "impact" }, el("strong", {}, title), el("p", {}, text));

/**
 * Cards summarising commute CO2 savings and indoor air.
 * @param {PlanResponse['metrics']} m
 * @returns {HTMLElement}
 */
export function buildImpact(m) {
  const { indoor } = m;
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
 * Source badge, headline, summary and optional household alerts.
 * @param {PlanResponse} r
 * @returns {Node[]}
 */
function planIntro(r) {
  const { plan } = r;
  const nodes = [
    el("span", { class: "badge" }, sourceBadge(r.source)),
    el("h3", {}, plan.headline),
    el("p", {}, plan.summary),
  ];
  if (plan.alerts.length) {
    nodes.push(
      el("h3", {}, "Alerts for your household"),
      el("ul", { class: "alerts" }, ...plan.alerts.map((a) => el("li", {}, a))),
    );
  }
  return nodes;
}

/**
 * The timed daily routine as an ordered list.
 * @param {PlanResponse['plan']['routine']} routine
 * @returns {HTMLElement}
 */
const routineList = (routine) =>
  el(
    "ol",
    { class: "timeline" },
    ...routine.map((s) =>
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
  );

/**
 * Indoor-air hacks and sustainable swaps as two bulleted lists.
 * @param {PlanResponse['plan']} plan
 * @returns {Node[]}
 */
function hacksAndSwaps(plan) {
  return [
    el("h3", {}, "Clean your indoor air"),
    el(
      "ul",
      {},
      ...plan.indoorHacks.map((h) => el("li", {}, el("strong", {}, h.title), ": ", h.how, " ", el("em", {}, h.impact))),
    ),
    el("h3", {}, "Sustainable swaps"),
    el("ul", {}, ...plan.alternatives.map((a) => el("li", {}, el("strong", {}, a.swap), ": ", a.impact))),
  ];
}

/**
 * Render the personalised plan; AI text is tagged with the plan language.
 * @param {PlanResponse} r
 * @param {string} lang BCP 47 code of the language the plan was written in
 * @returns {void}
 */
export function renderPlan(r, lang) {
  const frag = document.createDocumentFragment();
  frag.append(
    ...planIntro(r),
    el("h3", {}, "Your day"),
    routineList(r.plan.routine),
    ...hacksAndSwaps(r.plan),
    el("h3", {}, "Your impact in numbers"),
    buildImpact(r.metrics),
  );
  $("plan-body").lang = lang;
  $("plan-body").replaceChildren(frag);
}
