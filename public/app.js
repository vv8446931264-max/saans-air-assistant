// @ts-check
/**
 * @typedef {{ name: string, admin1?: string, country?: string, lat: number, lon: number }} Place
 * @typedef {{ start: string, end: string, avgPm25: number }} Win
 * @typedef {{ time: string, pm25: number, usAqi: number }} Hour
 * @typedef {{
 *   location: { lat: number, lon: number, timezone: string },
 *   current: { time: string, usAqi: number, pm25: number },
 *   category: { level: number, label: string, color: string, advice: string },
 *   weather: { temperatureC: number, windKmh: number, humidity: number, boundaryLayerM: number },
 *   smogTrap: boolean, cigarettesPerDay: number, hourly: Hour[],
 *   windows: { outdoor: Win | null, worst: Win | null }
 * }} Air
 * @typedef {{
 *   source: 'bedrock' | 'gemini' | 'fallback', air: Air,
 *   metrics: {
 *     indoor: { outdoorPm25: number, closedNoPurifier: number, withPurifier: number, purifierCadr: number },
 *     commute: { mode: string, weeklyKgCo2Saved: number, yearlyKgCo2Saved: number }[],
 *     currentCommuteWeeklyKgCo2: number },
 *   plan: {
 *     headline: string, summary: string,
 *     routine: { time: string, action: string, why: string }[],
 *     indoorHacks: { title: string, how: string, impact: string }[],
 *     alternatives: { swap: string, impact: string }[],
 *     alerts: string[] }
 * }} PlanResponse
 */

const DELHI = { name: 'Delhi', lat: 28.61, lon: 77.21 };
const AQI_BANDS = [50, 100, 150, 200, 300];
/** @type {Record<string, string>} */
const MODE_LABEL = {
  car: 'car', two_wheeler: 'two-wheeler', auto: 'auto-rickshaw', bus: 'bus',
  metro: 'metro', bicycle: 'bicycle', walk: 'walking', wfh: 'working from home',
};
const SVG_NS = 'http://www.w3.org/2000/svg';
const CHART = { barW: 10, gap: 2, plotH: 90, top: 6 };

/** @type {{ lat: number, lon: number, name: string }} */
let place = { ...DELHI };
/** @type {AbortController | null} */
let airController = null;

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * Build an element; children are always appended as text or nodes, never parsed as HTML.
 * @param {string} tag
 * @param {Record<string, string | number | boolean | null | undefined>} [attrs]
 * @param {...(string | number | Node | null | undefined | false)} children
 * @returns {HTMLElement}
 */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) {
    if (c != null && c !== false) node.append(typeof c === 'number' ? String(c) : c);
  }
  return node;
}

/**
 * @param {string} tag
 * @param {Record<string, string | number>} attrs
 * @param {...Node} kids
 */
function svg(tag, attrs, ...kids) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  node.append(...kids);
  return node;
}

/** @param {string} msg */
function showError(msg) { $('error').textContent = msg; }
function clearError() { $('error').textContent = ''; }

/** @param {number} aqi */
function levelOf(aqi) {
  const i = AQI_BANDS.findIndex((max) => aqi <= max);
  return i === -1 ? 5 : i;
}
/** @param {string} iso local ISO time without offset */
const hhmm = (iso) => iso.slice(11, 16);
/** @param {number} n @param {number} [d] */
const num = (n, d = 1) => Number(n.toFixed(d)).toLocaleString('en-IN');

/**
 * @param {Win | null} w
 * @param {string} nowIso
 */
function fmtWindow(w, nowIso) {
  if (!w) return 'Not available';
  const day = w.start.slice(0, 10) === nowIso.slice(0, 10) ? 'today' : 'tomorrow';
  return `${day} ${hhmm(w.start)}–${hhmm(w.end)} (avg PM2.5 ${num(w.avgPm25)} µg/m³)`;
}

/** @param {unknown} err @param {string} fallback */
const messageOf = (err, fallback) => (err instanceof Error ? err.message : fallback);

/** @param {Response} res */
async function errorMessage(res) {
  try {
    const body = await res.json();
    if (body && typeof body.error === 'string') return body.error;
  } catch { /* fall through to generic message */ }
  return `Request failed (${res.status}).`;
}

/**
 * Fetch JSON; throws an Error carrying the server's `{error}` message on failure.
 * @param {string} url
 * @param {RequestInit} [init]
 */
async function fetchJson(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json();
}

/** @param {unknown} body */
const postJson = (body) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

// ---------- Location ----------

/** @param {Place[]} results */
function renderPlaces(results) {
  const frag = document.createDocumentFragment();
  for (const p of results) {
    const label = [p.name, p.admin1, p.country].filter(Boolean).join(', ');
    const btn = el('button', { type: 'button', class: 'btn' }, label);
    btn.addEventListener('click', () => {
      $('geo-results').replaceChildren();
      $('search-status').textContent = `Selected ${label}.`;
      loadAir(p.lat, p.lon, p.name);
    });
    frag.append(el('li', {}, btn));
  }
  $('geo-results').replaceChildren(frag);
}

/** @param {Event} e */
async function onSearch(e) {
  e.preventDefault();
  clearError();
  const q = /** @type {HTMLInputElement} */ ($('q')).value.trim();
  $('search-status').textContent = 'Searching…';
  try {
    const data = await fetchJson(`/api/geocode?q=${encodeURIComponent(q)}`);
    const results = /** @type {Place[]} */ (data.results ?? []).slice(0, 5);
    $('search-status').textContent = results.length
      ? `${results.length} place(s) found. Choose one:`
      : 'No places found. Try another spelling.';
    renderPlaces(results);
  } catch (err) {
    $('search-status').textContent = '';
    showError(messageOf(err, 'Search failed.'));
  }
}

function onGeolocate() {
  clearError();
  if (!navigator.geolocation) {
    showError('Your browser does not support location. Please search for your city instead.');
    return;
  }
  $('search-status').textContent = 'Finding your location…';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      $('search-status').textContent = 'Using your current location.';
      loadAir(pos.coords.latitude, pos.coords.longitude, 'Your location');
    },
    () => {
      $('search-status').textContent = '';
      showError('Location access was denied or unavailable. Please search for your city instead.');
    },
    { timeout: 10000, maximumAge: 300000 },
  );
}

// ---------- Air card ----------

/**
 * @param {number} lat
 * @param {number} lon
 * @param {string} name
 */
async function loadAir(lat, lon, name) {
  airController?.abort();
  const controller = new AbortController();
  airController = controller;
  place = { lat, lon, name };
  clearError();
  $('air').setAttribute('aria-busy', 'true');
  try {
    /** @type {Air} */
    const air = await fetchJson(`/api/air?lat=${lat}&lon=${lon}`, { signal: controller.signal });
    renderAir(air);
  } catch (err) {
    if (!controller.signal.aborted) showError(messageOf(err, 'Could not load air quality.'));
  } finally {
    if (airController === controller) $('air').setAttribute('aria-busy', 'false');
  }
}

/** @param {Hour[]} hourly */
function buildChart(hourly) {
  const { barW, gap, plotH, top } = CHART;
  const max = Math.max(1, ...hourly.map((h) => h.pm25));
  const base = top + plotH;
  const width = hourly.length * (barW + gap);
  const peak = hourly.reduce((a, b) => (b.pm25 > a.pm25 ? b : a), /** @type {Hour} */ (hourly[0]));
  const low = Math.min(...hourly.map((h) => h.pm25));
  const label = `Bar chart of hourly PM2.5 for the next ${hourly.length} hours, from ${num(low)} to ${num(peak.pm25)} µg/m³, highest around ${hhmm(peak.time)}.`;
  const chart = svg('svg', { class: 'chart', viewBox: `0 0 ${width} ${base + 16}`, role: 'img', 'aria-label': label });
  hourly.forEach((h, i) => {
    const height = Math.max(1, (h.pm25 / max) * plotH);
    const x = i * (barW + gap);
    chart.append(svg('rect', { class: `aqi-${levelOf(h.usAqi)}`, x, y: base - height, width: barW, height }));
    if (i % 4 === 0) chart.append(svg('text', { x, y: base + 11 }, document.createTextNode(hhmm(h.time))));
  });
  chart.append(svg('line', { x1: 0, x2: width, y1: base, y2: base }));
  return chart;
}

/** @param {Hour[]} hourly */
function buildDataTable(hourly) {
  const rows = hourly.map((h) => el('tr', {}, el('td', {}, hhmm(h.time)), el('td', {}, num(h.pm25)), el('td', {}, h.usAqi)));
  const head = el('tr', {}, el('th', { scope: 'col' }, 'Time'), el('th', { scope: 'col' }, 'PM2.5 (µg/m³)'), el('th', { scope: 'col' }, 'US AQI'));
  const table = el('table', {},
    el('caption', { class: 'vh' }, 'Hourly PM2.5 forecast'),
    el('thead', {}, head),
    el('tbody', {}, ...rows));
  return el('details', {}, el('summary', {}, 'Show data table'), table);
}

/** @param {Air} air */
function renderAir(air) {
  const { current: c, category: cat, weather: w } = air;
  const level = Math.min(5, Math.max(0, cat.level));
  const frag = document.createDocumentFragment();
  frag.append(
    el('p', { class: 'muted' }, `${place.name} · updated ${hhmm(c.time)} local time`),
    el('div', { class: 'aqi-hero' },
      el('div', { class: 'aqi-num', 'aria-label': `US AQI ${c.usAqi}` }, c.usAqi),
      el('span', { class: `chip aqi-${level}` }, el('span', { class: 'swatch', 'aria-hidden': 'true' }), cat.label)),
    el('p', {}, cat.advice),
    el('div', { class: 'stats' },
      el('div', { class: 'stat' }, 'PM2.5', el('b', {}, `${num(c.pm25)} µg/m³`)),
      el('div', { class: 'stat' }, 'Equivalent to smoking', el('b', {}, `≈ ${num(air.cigarettesPerDay)} cigarettes/day`),
        el('small', { class: 'muted' }, 'Berkeley Earth rule of thumb: 22 µg/m³ of PM2.5 over 24 h ≈ 1 cigarette.')),
      el('div', { class: 'stat' }, 'Wind · mixing layer', el('b', {}, `${num(w.windKmh)} km/h · ${num(w.boundaryLayerM, 0)} m`))));
  if (air.smogTrap) {
    frag.append(el('div', { class: 'banner' },
      el('h3', {}, 'Smog trap: pollution is stuck near the ground'),
      el('p', {}, 'Wind is low and the mixing layer is shallow, so pollutants cannot disperse and build up where you breathe. Limit outdoor exertion and keep indoor air clean.')));
  }
  const hasHours = air.hourly.length > 0;
  frag.append(
    el('h3', {}, 'Next 24 hours of PM2.5'),
    hasHours ? buildChart(air.hourly) : el('p', { class: 'muted' }, 'No forecast available.'),
    hasHours ? buildDataTable(air.hourly) : '',
    el('p', {}, el('strong', {}, 'Best time outdoors: '), fmtWindow(air.windows.outdoor, c.time)),
    el('p', {}, el('strong', {}, 'Worst time: '), fmtWindow(air.windows.worst, c.time)));
  $('air-body').replaceChildren(frag);
}

// ---------- Household profile and plan ----------

/** @param {FormData} fd @param {string} name */
const checked = (fd, name) => fd.getAll(name).map(String);
/** @param {FormData} fd @param {string} name */
const field = (fd, name) => String(fd.get(name) ?? '');

/** @param {FormData} fd */
function buildProfile(fd) {
  const who = checked(fd, 'household');
  return {
    household: {
      children: who.includes('children'), elderly: who.includes('elderly'),
      respiratory: who.includes('respiratory'), pregnant: who.includes('pregnant'),
    },
    commute: { mode: field(fd, 'mode'), km: Number(field(fd, 'km')), daysPerWeek: Number(field(fd, 'daysPerWeek')) },
    home: {
      roomM2: Number(field(fd, 'roomM2')), purifierCadr: Number(field(fd, 'purifierCadr')),
      cooking: field(fd, 'cooking'), heating: field(fd, 'heating'),
    },
    activities: checked(fd, 'activities'),
  };
}

/** @param {HTMLFormElement} form */
function buildBody(form) {
  const fd = new FormData(form);
  return { lat: place.lat, lon: place.lon, language: field(fd, 'language'), profile: buildProfile(fd) };
}

/** @param {PlanResponse['metrics']} m */
function buildImpact(m) {
  const { indoor } = m;
  const cards = m.commute.map((c) => el('div', { class: 'impact' },
    el('strong', {}, `Switch to ${MODE_LABEL[c.mode] ?? c.mode}`),
    el('p', {}, `saves ${num(c.weeklyKgCo2Saved)} kg CO₂/week · ${num(c.yearlyKgCo2Saved, 0)} kg/year`)));
  if (!cards.length) {
    cards.push(el('div', { class: 'impact' }, el('strong', {}, 'Commute'),
      el('p', {}, `Already low-carbon: about ${num(m.currentCommuteWeeklyKgCo2)} kg CO₂/week.`)));
  }
  cards.push(el('div', { class: 'impact' }, el('strong', {}, 'Indoor air'),
    el('p', {}, `Closed room, no purifier ≈ ${num(indoor.closedNoPurifier)} µg/m³ → with a ${num(indoor.purifierCadr, 0)} m³/h purifier ≈ ${num(indoor.withPurifier)} µg/m³ (outdoor ${num(indoor.outdoorPm25)}).`)));
  return el('div', { class: 'impact-grid' }, ...cards);
}

/** @param {PlanResponse} r */
function renderPlan(r) {
  const { plan } = r;
  const badge = r.source === 'fallback' ? 'Offline rule-based plan' : `AI-written by ${r.source === 'bedrock' ? 'Amazon Bedrock' : 'Google Gemini'} · numbers computed from live CAMS data`;
  const frag = document.createDocumentFragment();
  frag.append(
    el('span', { class: 'badge' }, badge),
    el('h3', {}, plan.headline),
    el('p', {}, plan.summary));
  if (plan.alerts.length) {
    frag.append(el('h3', {}, 'Alerts for your household'),
      el('ul', { class: 'alerts' }, ...plan.alerts.map((a) => el('li', {}, a))));
  }
  frag.append(
    el('h3', {}, 'Your day'),
    el('ol', { class: 'timeline' }, ...plan.routine.map((s) =>
      el('li', {}, el('span', { class: 't' }, s.time), ' ', el('strong', {}, s.action), el('br'), el('span', { class: 'muted' }, s.why)))),
    el('h3', {}, 'Clean your indoor air'),
    el('ul', {}, ...plan.indoorHacks.map((h) =>
      el('li', {}, el('strong', {}, h.title), ': ', h.how, ' ', el('em', {}, h.impact)))),
    el('h3', {}, 'Sustainable swaps'),
    el('ul', {}, ...plan.alternatives.map((a) => el('li', {}, el('strong', {}, a.swap), ': ', a.impact))),
    el('h3', {}, 'Your impact in numbers'),
    buildImpact(r.metrics));
  $('plan-body').replaceChildren(frag);
}

/** @param {Event} e */
async function onPlan(e) {
  e.preventDefault();
  const form = /** @type {HTMLFormElement} */ (e.currentTarget);
  const btn = /** @type {HTMLButtonElement} */ ($('plan-btn'));
  const section = $('plan');
  clearError();
  btn.disabled = true;
  section.hidden = false;
  section.setAttribute('aria-busy', 'true');
  $('plan-body').replaceChildren(el('p', { class: 'muted' }, 'Building your personalised plan… this can take up to 20 seconds.'));
  try {
    const body = buildBody(form);
    /** @type {PlanResponse} */
    const data = await fetchJson('/api/plan', postJson(body));
    document.documentElement.lang = body.language;
    renderPlan(data);
    $('plan-h').focus();
  } catch (err) {
    section.hidden = true;
    showError(messageOf(err, 'Could not generate the plan.'));
  } finally {
    section.setAttribute('aria-busy', 'false');
    btn.disabled = false;
  }
}

// ---------- Ask Saans (streamed) ----------

/** @param {Event} e */
async function onAsk(e) {
  e.preventDefault();
  const btn = /** @type {HTMLButtonElement} */ ($('ask-btn'));
  const out = $('ask-out');
  const base = buildBody(/** @type {HTMLFormElement} */ ($('profile-form')));
  const question = /** @type {HTMLTextAreaElement} */ ($('question')).value.trim();
  clearError();
  btn.disabled = true;
  out.setAttribute('aria-busy', 'true');
  out.textContent = '';
  try {
    const res = await fetch('/api/ask', postJson({ ...base, question }));
    if (!res.ok || !res.body) throw new Error(await errorMessage(res));
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out.append(decoder.decode(value, { stream: true }));
    }
  } catch (err) {
    showError(messageOf(err, 'Could not get an answer.'));
  } finally {
    out.setAttribute('aria-busy', 'false');
    btn.disabled = false;
  }
}

// ---------- Init ----------

$('search-form').addEventListener('submit', onSearch);
$('geo-btn').addEventListener('click', onGeolocate);
$('profile-form').addEventListener('submit', onPlan);
$('ask-form').addEventListener('submit', onAsk);
loadAir(DELHI.lat, DELHI.lon, DELHI.name);
