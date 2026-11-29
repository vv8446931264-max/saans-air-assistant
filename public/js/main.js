// @ts-check
/** Entry point: wires the search, location, plan and question forms to the API and keeps the page state. */
import { fetchJson, messageOf, postJson, streamText } from "./api.js";
import { $, clearError, el, setInvalid, showError } from "./dom.js";
import { buildBody } from "./profile.js";
import { renderPlan } from "./plan-view.js";
import { renderAir, renderPlaces } from "./views.js";

/** @typedef {import('./types.js').Air} Air */
/** @typedef {import('./types.js').Place} Place */
/** @typedef {import('./types.js').PlanResponse} PlanResponse */

const DELHI = { name: "Delhi", lat: 28.61, lon: 77.21 };
/** Give up on GPS after 10 s; accept a fix up to 5 minutes old (air data is per ~1 km anyway). */
const GEO_OPTIONS = { timeout: 10_000, maximumAge: 300_000 };

let place = { ...DELHI };
/** @type {AbortController | null} */
let airController = null;

/**
 * Update the polite status line under the search box.
 * @param {string} text
 * @returns {void}
 */
const setStatus = (text) => {
  $("search-status").textContent = text;
};

/**
 * Load and render air quality for a location, cancelling any request still in flight.
 * @param {number} lat
 * @param {number} lon
 * @param {string} name
 * @returns {Promise<void>}
 */
async function loadAir(lat, lon, name) {
  airController?.abort();
  const controller = new AbortController();
  airController = controller;
  place = { lat, lon, name };
  clearError();
  $("air").setAttribute("aria-busy", "true");
  try {
    const air = /** @type {Air} */ (await fetchJson(`/api/air?lat=${lat}&lon=${lon}`, { signal: controller.signal }));
    renderAir(air, name);
    setStatus(`Air quality updated for ${name}`);
  } catch (err) {
    if (!controller.signal.aborted) showError(messageOf(err, "Could not load air quality."));
  } finally {
    if (airController === controller) $("air").setAttribute("aria-busy", "false");
  }
}

/**
 * Search submit: geocode the query and list up to five places to choose from.
 * @param {Event} e
 * @returns {Promise<void>}
 */
async function onSearch(e) {
  e.preventDefault();
  clearError();
  const input = $("q");
  const q = /** @type {HTMLInputElement} */ (input).value.trim();
  setStatus("Searching…");
  try {
    const data = /** @type {{ results?: Place[] }} */ (await fetchJson(`/api/geocode?q=${encodeURIComponent(q)}`));
    const results = (data.results ?? []).slice(0, 5);
    renderPlaces(results, (p, label) => {
      $("geo-results").replaceChildren();
      setStatus(`Selected ${label}.`);
      $("air-h").focus();
      void loadAir(p.lat, p.lon, p.name);
    });
    setStatus(
      results.length ? `${results.length} place(s) found. Choose one:` : "No places found. Try another spelling.",
    );
    setInvalid(input, results.length ? null : "search-status");
  } catch (err) {
    setStatus(messageOf(err, "Search failed."));
    setInvalid(input, "search-status");
    showError(messageOf(err, "Search failed."));
  }
}

/**
 * "Use my location": ask the browser for a position and load its air quality.
 * @returns {void}
 */
function onGeolocate() {
  clearError();
  if (!("geolocation" in navigator)) {
    showError("Your browser does not support location. Please search for your city instead.");
    return;
  }
  setStatus("Finding your location…");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      setStatus("Using your current location.");
      void loadAir(pos.coords.latitude, pos.coords.longitude, "Your location");
    },
    () => {
      setStatus("");
      showError("Location access was denied or unavailable. Please search for your city instead.");
    },
    GEO_OPTIONS,
  );
}

/**
 * Household form submit: request the personalised plan, render it and move focus to its heading.
 * @param {Event} e
 * @returns {Promise<void>}
 */
async function onPlan(e) {
  e.preventDefault();
  const btn = /** @type {HTMLButtonElement} */ ($("plan-btn"));
  const section = $("plan");
  clearError();
  btn.disabled = true;
  section.hidden = false;
  section.setAttribute("aria-busy", "true");
  $("plan-body").replaceChildren(
    el("p", { class: "muted" }, "Building your personalised plan… this can take up to 20 seconds."),
  );
  try {
    const body = buildBody(new FormData(/** @type {HTMLFormElement} */ (e.currentTarget)), place);
    const data = /** @type {PlanResponse} */ (await fetchJson("/api/plan", postJson(body)));
    renderPlan(data, body.language);
    $("plan-h").focus();
  } catch (err) {
    section.hidden = true;
    showError(messageOf(err, "Could not generate the plan."));
  } finally {
    section.setAttribute("aria-busy", "false");
    btn.disabled = false;
  }
}

/**
 * Question form submit: stream the grounded answer into the output region as it arrives.
 * @param {Event} e
 * @returns {Promise<void>}
 */
async function onAsk(e) {
  e.preventDefault();
  const btn = /** @type {HTMLButtonElement} */ ($("ask-btn"));
  const out = $("ask-out");
  const base = buildBody(new FormData(/** @type {HTMLFormElement} */ ($("profile-form"))), place);
  const question = /** @type {HTMLTextAreaElement} */ ($("question")).value.trim();
  clearError();
  btn.disabled = true;
  out.setAttribute("aria-busy", "true");
  out.lang = base.language;
  out.textContent = "";
  try {
    await streamText("/api/ask", { ...base, question }, (text) => {
      out.append(text);
    });
  } catch (err) {
    showError(messageOf(err, "Could not get an answer."));
  } finally {
    out.setAttribute("aria-busy", "false");
    btn.disabled = false;
  }
}

$("search-form").addEventListener("submit", (e) => {
  void onSearch(e);
});
for (const chip of document.querySelectorAll("[data-q]")) {
  chip.addEventListener("click", () => {
    const box = /** @type {HTMLTextAreaElement} */ ($("question"));
    box.value = chip.textContent;
    box.focus();
  });
}
$("geo-btn").addEventListener("click", onGeolocate);
$("profile-form").addEventListener("submit", (e) => {
  void onPlan(e);
});
$("ask-form").addEventListener("submit", (e) => {
  void onAsk(e);
});
void loadAir(DELHI.lat, DELHI.lon, DELHI.name);
