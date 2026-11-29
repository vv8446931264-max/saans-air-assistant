# Saans — Urban Air Quality Assistant · Build spec

Challenge: GenAI assistant that helps families/communities navigate severe winter smog and urban
air pollution — low-emission daily routines, indoor air quality hacks, sustainable alternatives
tailored to location + lifestyle, and a clear explanation of the direct impact of each choice.

## Principle
**AI explains, code computes.** Every number the user sees (AQI, PM2.5, clean-air windows,
indoor PM estimates, CO2 saved, cigarette equivalents) is computed by deterministic, unit-tested
TypeScript from live Open-Meteo (CAMS) data. Gemini only writes the plain-language plan and is
told to reuse those numbers verbatim. If Gemini is down, a rule-based plan is returned (`source: "fallback"`).

## Stack (zero build step, one runtime dependency)
- Node 24, native TypeScript type-stripping (`node src/server.ts`), stdlib `node:http`. Only runtime dep: `zod`.
- Frontend: static `public/index.html`, `public/styles.css`, `public/app.js` (vanilla ES module, `// @ts-check`, no framework, no inline scripts/styles → strict CSP `script-src 'self'`).
- Static files are an allowlist read into memory at boot, pre-compressed (brotli + gzip), served with ETag.
- Gemini via REST `fetch` (no SDK). Vertex AI with metadata-server ADC token when `VERTEX_PROJECT` is set, else `GEMINI_API_KEY` sent in the `x-goog-api-key` header.
- Tests: `node --test` (built-in runner), no test deps.

## API (all JSON; errors are `{ "error": string }` with 400/404/413/415/429/502)

### GET /api/health → `{ "ok": true }`

### GET /api/geocode?q=Delhi
`q`: 2–80 chars. → `{ "results": [ { "name": "Delhi", "admin1": "Delhi", "country": "India", "lat": 28.65, "lon": 77.23 } ] }` (max 5)

### GET /api/air?lat=28.61&lon=77.21
→
```json
{
  "location": { "lat": 28.61, "lon": 77.21, "timezone": "Asia/Kolkata" },
  "current": { "time": "2026-11-29T15:30", "usAqi": 229, "pm25": 72.6, "pm10": 75.2, "no2": 35.5, "o3": 167, "co": 788 },
  "category": { "level": 4, "label": "Very Unhealthy", "color": "#8f3f97", "advice": "Everyone should avoid prolonged outdoor exertion." },
  "weather": { "temperatureC": 22.2, "windKmh": 2.3, "humidity": 56, "boundaryLayerM": 25 },
  "smogTrap": true,
  "cigarettesPerDay": 3.3,
  "hourly": [ { "time": "2026-11-29T16:00", "pm25": 87.3, "usAqi": 228 } ],
  "windows": {
    "outdoor": { "start": "2026-11-30T13:00", "end": "2026-11-30T15:00", "avgPm25": 41.2 },
    "worst":   { "start": "2026-11-29T22:00", "end": "2026-11-30T00:00", "avgPm25": 230.5 }
  }
}
```
- `category.level` 0..5 = Good, Moderate, Unhealthy for Sensitive Groups, Unhealthy, Very Unhealthy, Hazardous (US EPA AQI bands 0–50, 51–100, 101–150, 151–200, 201–300, 301+).
- `hourly`: next 24 hours. `windows.outdoor` = lowest-average 2-hour window between 06:00 and 21:00 local; `windows.worst` = highest 2-hour window.
- `smogTrap`: true when wind < 7 km/h AND boundary layer < 300 m (pollution can't disperse).
- `cigarettesPerDay`: pm25 / 22 (Berkeley Earth equivalence), 1 decimal.

### POST /api/plan
Body (strict — unknown keys rejected, max 4 KB):
```json
{
  "lat": 28.61, "lon": 77.21,
  "language": "en",               // en | hi | bn | mr | ta | te | es
  "profile": {
    "household": { "children": true, "elderly": false, "respiratory": true, "pregnant": false },
    "commute":   { "mode": "car", "km": 12, "daysPerWeek": 5 },   // mode: car | two_wheeler | auto | bus | metro | bicycle | walk | wfh ; km 0–200 ; days 0–7
    "home":      { "roomM2": 12, "purifierCadr": 0, "cooking": "lpg", "heating": "none" }, // cooking: lpg | png | electric | biomass ; heating: none | electric | gas | coal_wood | kerosene ; roomM2 4–100 ; purifierCadr 0–1000 (m³/h)
    "activities":["morning_walk", "school_run"] // subset of: morning_walk | school_run | outdoor_sports | evening_market | cycling ; max 5
  }
}
```
→
```json
{
  "source": "gemini",            // or "fallback"
  "air": { ...same shape as /api/air... },
  "metrics": {
    "indoor": { "outdoorPm25": 72.6, "closedNoPurifier": 51.9, "withPurifier": 9.1, "windowsOpen": 62.2, "purifierCadr": 300, "roomM3": 33 },
    "commute": [ { "mode": "metro", "weeklyKgCo2Saved": 16.8, "yearlyKgCo2Saved": 806 } ],  // alternatives better than current mode, best first
    "currentCommuteWeeklyKgCo2": 20.4
  },
  "plan": {
    "headline": "string ≤ 140",
    "summary": "string ≤ 600",
    "routine":      [ { "time": "07:00", "action": "string", "why": "string" } ],          // 4–8 items, chronological
    "indoorHacks":  [ { "title": "string", "how": "string", "impact": "string" } ],       // 3–6
    "alternatives": [ { "swap": "string", "impact": "string" } ],                        // 2–5
    "alerts":       [ "string" ]                                                          // 0–4, for vulnerable members
  }
}
```
If no purifier (`purifierCadr` 0) `withPurifier` is computed for a typical 250 m³/h unit and `purifierCadr` reports 250.

### POST /api/ask
Body: `{ "lat", "lon", "language", "question": string 3–500, "profile"?: same as above }` →
`text/plain; charset=utf-8` streamed (chunked). Answer is grounded in current air data; ends with a one-line health disclaimer.

## UX
One page. Sections: 1) location (search box + "Use my location" button, geolocation),
2) live air card (AQI number + category text + color swatch, PM2.5, cigarettes/day, smog-trap banner,
24-h PM2.5 bar chart as accessible inline SVG/HTML with a data table alternative, best & worst window),
3) "Your household" form (fieldsets: who lives here, commute, home, activities, language),
4) generated plan (routine timeline, indoor hacks, sustainable swaps with impact numbers from `metrics`, alerts),
5) "Ask Saans" follow-up box with streamed answer.
Accessibility: skip link, landmarks, labels/legends, `aria-live="polite"` for results, `aria-busy` while loading,
focus moved to result heading after generation, visible focus ring, never color-only (text label beside color),
contrast ≥ 4.5:1, `prefers-reduced-motion`, `prefers-color-scheme` dark, works at 320 px, `lang` attribute follows language.
