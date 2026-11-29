# Saans architecture and API reference

Saans turns live city air data into a personalised, quantified plan for a household. This document
describes how the code is organised, how a request flows through it, and the HTTP API it exposes.

## Principle

**AI explains, code computes.** Every number the user sees (AQI, PM2.5, clean-air windows, indoor PM2.5
estimates, CO2 saved, cigarette equivalents) is computed by deterministic, unit-tested TypeScript from
Open-Meteo (Copernicus CAMS) data. The model writes the plain-language plan and is told to quote those
numbers. If no model answers, a rule-based plan is returned instead.

## Runtime

- Node.js 24 runs the TypeScript sources directly (native type stripping). There is no build step for
  local development or the container image.
- `node:http` server with no framework. Runtime dependencies: `zod` and `@aws-sdk/client-bedrock-runtime`.
- Frontend: static HTML, CSS and vanilla ES modules, with no framework and no inline scripts or styles.
- The same `handle()` function serves the Node server, the Lambda bundle, the Vercel bundle and the tests.

## Modules

### Server layer

| Module             | Responsibility                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/server.ts`    | Route table, the `handle()` entry point, and the process wiring in `start()` (listen, SIGTERM). Nothing else.                         |
| `src/http.ts`      | Security headers, `HttpError`, JSON responses (brotli or gzip at 1 KB and above), body reading (4 KB cap), Zod validation, client IP. |
| `src/static.ts`    | Loads every servable file under `public/` at boot, hashes it (ETag), pre-compresses it, and serves it from memory.                    |
| `src/config.ts`    | Environment variables validated with Zod once at startup. Invalid configuration stops the process before it serves requests.          |
| `src/log.ts`       | Structured JSON logs, one line per event, for CloudWatch and Cloud Logging.                                                           |
| `src/ratelimit.ts` | Per-key token bucket.                                                                                                                 |
| `src/cache.ts`     | TTL cache of promises with a size cap. Concurrent callers share one upstream call; failures are never cached.                         |

Static files are routable only if they were present at boot. Requests for anything else get a 404, so
path traversal is not possible.

### Domain layer

| Module            | Responsibility                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/air.ts`      | Open-Meteo air, weather and geocoding requests with timeouts and response validation. Caches air data and geocoding results.                                             |
| `src/aqi.ts`      | Pure maths: US AQI bands, smog-trap detection, cigarette equivalence, daytime clean and worst windows.                                                                   |
| `src/impact.ts`   | Commute CO2 model and the indoor PM2.5 mass balance (single-zone steady state).                                                                                          |
| `src/metrics.ts`  | Combines the two into the household metrics that the plan quotes.                                                                                                        |
| `src/schemas.ts`  | Zod schemas for every request, the household profile and the AI plan. The AI plan schema also yields the JSON Schema sent to models.                                     |
| `src/prompts.ts`  | System prompt and the plan and question prompt builders. User and sensor content is wrapped in `<data>` and `<question>` tags that the system prompt declares untrusted. |
| `src/fallback.ts` | Deterministic rule-based plan. Always satisfies the AI plan schema. English only.                                                                                        |
| `src/plan.ts`     | Orchestration: metrics, prompt, LLM failover, validation, fallback, and the 30-minute plan cache.                                                                        |

### LLM layer (`src/llm/`)

| Module               | Responsibility                                                                                                                                                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/llm/types.ts`   | `Provider` and `Prompt` contract, `LlmError`, and shared constants (temperature, token limit, timeout).                                                                                                                                       |
| `src/llm/bedrock.ts` | Amazon Bedrock Converse API. Authenticates with the Lambda IAM execution role. Plans use a forced `submit_result` tool call whose input schema is the plan JSON Schema. Questions use ConverseStream. Enabled when `BEDROCK_MODEL_ID` is set. |
| `src/llm/gemini.ts`  | Gemini REST client without an SDK. Vertex AI with a metadata-server token when `VERTEX_PROJECT` is set, otherwise Google AI Studio with `GEMINI_API_KEY` in the `x-goog-api-key` header. Retries 429 and 5xx responses twice with backoff.    |
| `src/llm/index.ts`   | Failover: Bedrock first, then Gemini. `parse` runs inside the loop, so an invalid answer also fails over.                                                                                                                                     |

Failover rules:

- **Structured plans:** each provider's output is validated with the plan schema. A failure moves on to the next provider. If every provider fails, `plan.ts` returns the rule-based plan with `source: "fallback"`.
- **Streamed answers:** the first provider that produces a first chunk is used. A failure after streaming has started is not retried, because the client already has partial text.
- **No provider configured:** plans fall back; questions return `502`.

### Frontend (`public/`)

| File            | Responsibility                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------- |
| `index.html`    | One page with a skip link, landmarks, labelled controls and fieldsets. No inline scripts or styles.             |
| `styles.css`    | Light and dark themes, responsive layout, reduced-motion support.                                               |
| `js/main.js`    | Entry point (`<script type="module">`). Wires events and page state.                                            |
| `js/api.js`     | `fetchJson`, `postJson`, error extraction, and the streamed-text reader for `/api/ask`.                         |
| `js/profile.js` | Pure builders that turn the household form into the `/api/plan` request body.                                   |
| `js/views.js`   | Renders the air card, search results and the plan. Text is set with `textContent` only.                         |
| `js/chart.js`   | Inline SVG bar chart of hourly PM2.5, plus the data table alternative.                                          |
| `js/format.js`  | Pure formatting (AQI band, time, Indian digit grouping, window labels). No DOM access, so Node tests import it. |
| `js/dom.js`     | DOM helpers. Text is always appended as text nodes.                                                             |
| `js/types.js`   | JSDoc typedefs that mirror the API responses. Checked with `// @ts-check`.                                      |

The modules are loaded with `modulepreload`. They are type-checked by `tsc` through `checkJs`.

### Scripts (`scripts/`)

| File                      | Purpose                                                                                                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/deploy-aws.ts`   | Bundles `src/server.ts` with esbuild, zips it with fflate together with `public/`, creates or updates a least-privilege IAM role, Lambda function and public Function URL with response streaming. Idempotent. |
| `scripts/build-vercel.ts` | Packages the app for Vercel's Build Output API v3 as one bundled function. A build target only, not the production host.                                                                                       |

Run with `npm run deploy:aws` and `npm run build:vercel`.

## Request flow: `POST /api/plan`

1. `readJson` checks the content type (415), the body size (413) and the JSON syntax (400).
2. `validate` checks the body against `planRequest` (400 with `Invalid <field>: <reason>`).
3. The rate limiter is charged only for valid requests.
4. `getAir` returns cached air data or fetches Open-Meteo. Coordinates are snapped to two decimals (about 1.1 km).
5. `generatePlan` computes the metrics, then asks `planCache` for a plan. A cache miss calls `generateStructured`, which runs the failover in `src/llm/index.ts`.
6. If every provider fails, `fallbackPlan` is used. The response still returns `200`.

## Caching and limits

| Item           | Limit                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| Air data       | 10 minutes per snapped coordinate, up to 500 entries.                                                        |
| Geocoding      | 24 hours per lowercased query, up to 500 entries.                                                            |
| AI plans       | 30 minutes per location, time, language and profile, up to 200 entries. Only successful AI plans are cached. |
| Rate limit     | `/api/plan` and `/api/ask`: burst of 10, then 6 per minute per client IP. Per instance only.                 |
| Request body   | 4,096 bytes.                                                                                                 |
| Model call     | 25-second timeout; 4,096 output tokens.                                                                      |
| Upstream calls | 8-second timeout for Open-Meteo.                                                                             |
| Client IP      | Last entry of `X-Forwarded-For`, because earlier entries are client-controlled.                              |

## Configuration

| Variable           | Default                 | Purpose                                                                                              |
| ------------------ | ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `PORT`             | `8080`                  | Listen port (1 to 65535).                                                                            |
| `BEDROCK_MODEL_ID` | unset                   | Enables Bedrock, for example `global.amazon.nova-2-lite-v1:0`. Region comes from `AWS_REGION`.       |
| `GEMINI_API_KEY`   | unset                   | Enables Gemini through Google AI Studio. Server-side only.                                           |
| `VERTEX_PROJECT`   | unset                   | Enables Gemini through Vertex AI (keyless, service account). Takes precedence over `GEMINI_API_KEY`. |
| `VERTEX_LOCATION`  | `global`                | Vertex AI location.                                                                                  |
| `GEMINI_MODEL`     | `gemini-3.5-flash-lite` | Gemini model name.                                                                                   |

Blank values count as unset.

## API reference

All responses are JSON unless noted. Every response carries the security headers listed under
[Security](#security-headers).

### Errors

Errors are `{ "error": string }`.

| Status | When                                                                                                                    |
| ------ | ----------------------------------------------------------------------------------------------------------------------- |
| 400    | Malformed JSON, or a query or body that fails validation (`Invalid <field>: <reason>`).                                 |
| 404    | Unknown path or method.                                                                                                 |
| 413    | Body larger than 4,096 bytes.                                                                                           |
| 415    | `POST` without `Content-Type: application/json`.                                                                        |
| 429    | Rate limit exceeded on `/api/plan` or `/api/ask`.                                                                       |
| 502    | Air data unavailable, or (for `/api/ask`) every model unavailable. The message is generic; details go to the logs only. |

Validation is strict. Unknown keys in queries and bodies are rejected.

### `GET /api/health`

Liveness check. Response: `{ "ok": true }`.

### `GET /api/geocode?q=<text>`

`q` is trimmed and must be 2 to 80 characters. Cached publicly for 24 hours.

```json
{
  "results": [{ "name": "Delhi", "admin1": "Delhi", "country": "India", "lat": 28.65, "lon": 77.23 }]
}
```

Up to 5 results. `admin1` and `country` are omitted when the upstream does not supply them.

### `GET /api/air?lat=<number>&lon=<number>`

`lat` is -90 to 90 and `lon` is -180 to 180. Cached privately for 5 minutes. The `location` values
are the snapped coordinates.

```json
{
  "location": { "lat": 28.61, "lon": 77.21, "timezone": "Asia/Kolkata" },
  "current": {
    "time": "2026-11-29T15:30",
    "usAqi": 229,
    "pm25": 72.6,
    "pm10": 75.2,
    "no2": 35.5,
    "o3": 167,
    "co": 788
  },
  "category": {
    "level": 4,
    "label": "Very Unhealthy",
    "color": "#8f3f97",
    "advice": "Avoid outdoor exertion, keep windows shut and run air purifiers."
  },
  "weather": { "temperatureC": 22.2, "windKmh": 2.3, "humidity": 56, "boundaryLayerM": 25 },
  "smogTrap": true,
  "cigarettesPerDay": 3.3,
  "hourly": [{ "time": "2026-11-29T16:00", "pm25": 87.3, "usAqi": 228 }],
  "windows": {
    "outdoor": { "start": "2026-11-30T13:00", "end": "2026-11-30T15:00", "avgPm25": 41.2 },
    "worst": { "start": "2026-11-29T22:00", "end": "2026-11-30T00:00", "avgPm25": 230.5 }
  }
}
```

Field notes (values above are illustrative):

- `current.pm25` and the other pollutants are in µg/m³ (CO is rounded to whole units).
- `category.level` is `0` to `5` for Good, Moderate, Unhealthy for Sensitive Groups, Unhealthy, Very Unhealthy and Hazardous (US EPA bands).
- `hourly` holds the next 24 hours, in local time without an offset. Hours with missing data are dropped.
- `windows.outdoor` is the lowest-average 2-hour window starting between 06:00 and 19:00 local time. `windows.worst` is the highest-average 2-hour window. Either can be `null`.
- `smogTrap` is `true` when wind is below 7 km/h and the boundary layer is below 300 m.
- `weather.boundaryLayerM` can be `null` when unavailable, in which case `smogTrap` is `false`.
- `cigarettesPerDay` is PM2.5 divided by 22 µg/m³, rounded to one decimal.

### `POST /api/plan`

Request (`application/json`, strict, at most 4 KB):

```json
{
  "lat": 28.61,
  "lon": 77.21,
  "language": "hi",
  "profile": {
    "household": { "children": true, "elderly": false, "respiratory": true, "pregnant": false },
    "commute": { "mode": "metro", "km": 12, "daysPerWeek": 5 },
    "home": { "roomM2": 12, "purifierCadr": 0, "cooking": "lpg", "heating": "none" },
    "activities": ["morning_walk", "school_run"]
  }
}
```

| Field                 | Allowed values                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------- |
| `lat`, `lon`          | Numbers within -90 to 90 and -180 to 180.                                                                       |
| `language`            | `en`, `hi`, `bn`, `mr`, `ta`, `te`, `es`.                                                                       |
| `household.*`         | Booleans: `children`, `elderly`, `respiratory`, `pregnant`.                                                     |
| `commute.mode`        | `car`, `two_wheeler`, `auto`, `bus`, `metro`, `bicycle`, `walk`, `wfh`.                                         |
| `commute.km`          | Number, 0 to 200 (one way).                                                                                     |
| `commute.daysPerWeek` | Integer, 0 to 7.                                                                                                |
| `home.roomM2`         | Number, 4 to 100.                                                                                               |
| `home.purifierCadr`   | Number, 0 to 1,000 (m³/h). `0` means no purifier.                                                               |
| `home.cooking`        | `lpg`, `png`, `electric`, `biomass`.                                                                            |
| `home.heating`        | `none`, `electric`, `gas`, `coal_wood`, `kerosene`.                                                             |
| `activities`          | Up to 5 of `morning_walk`, `school_run`, `outdoor_sports`, `evening_market`, `cycling`. Duplicates are removed. |

Response:

```json
{
  "source": "bedrock",
  "air": { "...": "same shape as GET /api/air" },
  "metrics": {
    "indoor": {
      "outdoorPm25": 72.6,
      "closedNoPurifier": 51.9,
      "withPurifier": 9.1,
      "windowsOpen": 62.2,
      "purifierCadr": 300,
      "roomM3": 33
    },
    "commute": [{ "mode": "metro", "weeklyKgCo2Saved": 16.8, "yearlyKgCo2Saved": 806 }],
    "currentCommuteWeeklyKgCo2": 20.4
  },
  "plan": {
    "headline": "string, up to 200 characters",
    "summary": "string, up to 1,200 characters",
    "routine": [{ "time": "07:00", "action": "string", "why": "string" }],
    "indoorHacks": [{ "title": "string", "how": "string", "impact": "string" }],
    "alternatives": [{ "swap": "string", "impact": "string" }],
    "alerts": ["string"]
  }
}
```

- `source` is `"bedrock"`, `"gemini"` or `"fallback"`. It names the provider that wrote the plan, or `"fallback"` for the rule-based plan.
- `metrics` is computed by the server. The model is asked to quote these figures, not to calculate them.
- `metrics.indoor.purifierCadr` is the purifier's rating, or 250 m³/h when `purifierCadr` is 0 (the typical scenario). `withPurifier` uses the same figure.
- `metrics.commute` lists up to three lower-carbon alternatives, best first. It is empty when none applies.
- `plan` limits: `routine` has 1 to 10 items in chronological order; `indoorHacks` has 1 to 8; `alternatives` has 1 to 6; `alerts` has 0 to 6.

### `POST /api/ask`

Request (`application/json`, strict, at most 4 KB):

```json
{
  "lat": 28.61,
  "lon": 77.21,
  "language": "en",
  "question": "Is it safe for my child to play outside this evening?",
  "profile": { "...": "optional, same shape as /api/plan" }
}
```

`question` is trimmed and must be 3 to 500 characters. Angle brackets are removed before the question
is placed in the prompt. `profile` is optional; without it the answer uses air data only.

Response: `text/plain; charset=utf-8`, streamed in chunks, `Cache-Control: no-store`. The answer is in
the requested language, plain text, at most about 170 words, and ends with a one-line note that it is
information, not medical advice.

Failures before the first chunk return a JSON error with the status codes above. If the model fails
after streaming has started, the response ends early without an error marker. Clients should treat an
answer that does not end with the disclaimer as incomplete. When the client disconnects, the server
stops reading from the model.

## Security headers

Applied to every response:

- `Content-Security-Policy`: `default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `connect-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`.
- `Strict-Transport-Security: max-age=63072000; includeSubDomains`
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: geolocation=(self), camera=(), microphone=(), payment=()`
- `Cross-Origin-Opener-Policy: same-origin`

## Static assets

- Every file under `public/` with a served type (`.html`, `.css`, `.js`, `.svg`, `.json`) is read at boot.
- `/` serves `index.html`.
- Responses carry a SHA-256-based ETag and `Cache-Control: public, max-age=300, must-revalidate`. A matching `If-None-Match` returns `304`.
- Brotli or gzip is used when the client accepts it. Both encodings are prepared at boot.
- `GET` and `HEAD` only. Other methods on static paths return `404`.
