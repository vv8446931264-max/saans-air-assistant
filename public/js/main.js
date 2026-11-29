// @ts-check
import { fetchJson, messageOf, postJson, streamText } from "./api.js";
import { $, clearError, el, setInvalid, showError } from "./dom.js";
import { buildBody } from "./profile.js";
import { renderAir, renderPlaces, renderPlan } from "./views.js";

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
    renderAir(await fetchJson(`/api/air?lat=${lat}&lon=${lon}`, { signal: controller.signal }), name);
  } catch (err) {
    if (!controller.signal.aborted) showError(messageOf(err, "Could not load air quality."));
  } finally {
    if (airController === controller) $("air").setAttribute("aria-busy", "false");
  }
}

/** @param {Event} e */
async function onSearch(e) {
  e.preventDefault();
  clearError();
  const input = $("q");
  const q = /** @type {HTMLInputElement} */ (input).value.trim();
  setStatus("Searching…");
  try {
    const data = await fetchJson(`/api/geocode?q=${encodeURIComponent(q)}`);
    const results = /** @type {Place[]} */ (data.results ?? []).slice(0, 5);
    renderPlaces(results, (p, label) => {
      $("geo-results").replaceChildren();
      setStatus(`Selected ${label}.`);
      loadAir(p.lat, p.lon, p.name);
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

function onGeolocate() {
  clearError();
  if (!navigator.geolocation) {
    showError("Your browser does not support location. Please search for your city instead.");
    return;
  }
  setStatus("Finding your location…");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      setStatus("Using your current location.");
      loadAir(pos.coords.latitude, pos.coords.longitude, "Your location");
    },
    () => {
      setStatus("");
      showError("Location access was denied or unavailable. Please search for your city instead.");
    },
    GEO_OPTIONS,
  );
}

/** @param {Event} e */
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
    /** @type {PlanResponse} */
    const data = await fetchJson("/api/plan", postJson(body));
    document.documentElement.lang = body.language;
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

/** @param {Event} e */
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
    await streamText("/api/ask", { ...base, question }, (text) => out.append(text));
  } catch (err) {
    showError(messageOf(err, "Could not get an answer."));
  } finally {
    out.setAttribute("aria-busy", "false");
    btn.disabled = false;
  }
}

$("search-form").addEventListener("submit", onSearch);
$("geo-btn").addEventListener("click", onGeolocate);
$("profile-form").addEventListener("submit", onPlan);
$("ask-form").addEventListener("submit", onAsk);
loadAir(DELHI.lat, DELHI.lon, DELHI.name);
