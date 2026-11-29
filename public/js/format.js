// @ts-check
/** Pure formatting helpers: no DOM access, safe to import from Node tests. */

/** @typedef {import('./types.js').Win} Win */
/** @typedef {import('./types.js').Source} Source */

/** Upper bounds (inclusive) of the US AQI bands 0-4; anything above is band 5. */
const AQI_BANDS = [50, 100, 150, 200, 300];

/** @type {Readonly<Record<string, string>>} */
export const MODE_LABEL = {
  car: "car",
  two_wheeler: "two-wheeler",
  auto: "auto-rickshaw",
  bus: "bus",
  metro: "metro",
  bicycle: "bicycle",
  walk: "walking",
  wfh: "working from home",
};

/**
 * Map a US AQI value to its colour band index (0 = Good ... 5 = Hazardous).
 * @param {number} aqi
 * @returns {number}
 */
export function levelOf(aqi) {
  const i = AQI_BANDS.findIndex((max) => aqi <= max);
  return i === -1 ? 5 : i;
}

/**
 * Extract HH:MM from a local ISO timestamp without offset.
 * @param {string} iso
 * @returns {string}
 */
export const hhmm = (iso) => iso.slice(11, 16);

/**
 * Round and format a number using Indian digit grouping.
 * @param {number} n
 * @param {number} [d] decimal places
 * @returns {string}
 */
export const num = (n, d = 1) => Number(n.toFixed(d)).toLocaleString("en-IN");

/**
 * Describe a time window relative to the current local time.
 * @param {Win | null} w
 * @param {string} nowIso current local ISO time
 * @returns {string}
 */
export function fmtWindow(w, nowIso) {
  if (!w) return "Not available";
  const day = w.start.slice(0, 10) === nowIso.slice(0, 10) ? "today" : "tomorrow";
  return `${day} ${hhmm(w.start)}–${hhmm(w.end)} (avg PM2.5 ${num(w.avgPm25)} µg/m³)`;
}

/**
 * Plain-text provenance badge for a plan response.
 * @param {Source} source
 * @returns {string}
 */
export function sourceBadge(source) {
  if (source === "fallback") return "Offline rule-based plan";
  const provider = source === "bedrock" ? "Amazon Bedrock" : "Google Gemini";
  return `AI-written by ${provider} · numbers computed from live CAMS data`;
}
