// @ts-check
/**
 * Shared JSDoc types for the Saans front end (mirrors the /api responses).
 * @typedef {{ name: string, admin1?: string, country?: string, lat: number, lon: number }} Place
 * @typedef {{ start: string, end: string, avgPm25: number }} Win
 * @typedef {{ time: string, pm25: number, usAqi: number }} Hour
 * @typedef {{
 *   location: { lat: number, lon: number, timezone: string },
 *   current: { time: string, usAqi: number, pm25: number },
 *   category: { level: number, label: string, color: string, advice: string },
 *   weather: { temperatureC: number, windKmh: number, humidity: number, boundaryLayerM: number | null },
 *   smogTrap: boolean, cigarettesPerDay: number, hourly: Hour[],
 *   windows: { outdoor: Win | null, worst: Win | null }
 * }} Air
 * @typedef {'bedrock' | 'gemini' | 'fallback'} Source
 * @typedef {{
 *   source: Source, air: Air,
 *   metrics: {
 *     indoor: { outdoorPm25: number, closedNoPurifier: number, windowsOpen: number, withPurifier: number, purifierCadr: number },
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
export {};
