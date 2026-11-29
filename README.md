# Saans: Urban Air Quality Assistant

> *Saans* means "breath" in Hindi. Saans turns live city air data into a personalised, quantified plan for families living through winter smog.

**Live demo (AWS):** https://55qzvqnie6goa3r5cumm6qly7a0waphk.lambda-url.ap-south-1.on.aws

![CI](https://github.com/vv8446931264-max/saans-air-assistant/actions/workflows/ci.yml/badge.svg)

> "Create a GenAI-powered assistant that helps families and communities navigate severe winter smog and urban air pollution. The application should suggest low-emission daily routines, indoor air quality hacks, and sustainable alternatives tailored to their location and lifestyle, while clearly explaining the direct impact of their choices."
>
> Google PromptWars, Challenge 6

## How Saans answers the challenge

| Requirement | Feature | Where in code |
|---|---|---|
| Severe winter smog | Live CAMS PM2.5 / US AQI from Open-Meteo; smog-trap flag when wind < 7 km/h and boundary layer < 300 m | `src/air.ts`, `src/aqi.ts` (`isSmogTrap`, `SMOG_TRAP`) |
| Low-emission daily routines | AI plan schedules outdoor time into the cleanest 2-hour daytime window and keeps people indoors during the worst window | `src/aqi.ts` (`findWindow`, O(n) sliding window), `src/plan.ts` |
| Indoor air quality hacks | Indoor PM2.5 estimate from a mass-balance model: C_in = P·a·C_out / (a + k + CADR/V), with and without a purifier and windows open | `src/impact.ts` (`indoorScenarios`) |
| Sustainable alternatives | Commute swaps with kg CO2 per week and per year; cooking and heating fuel swaps | `src/impact.ts` (`commuteImpact`), `src/plan.ts` |
| Tailored to location and lifestyle | Address search and browser geolocation; household profile (children, elderly, respiratory, pregnancy), commute, room size, purifier, cooking and heating fuel, activities; 7 languages | `src/air.ts` (`geocode`), `src/schemas.ts` (`profileSchema`), `public/index.html` |
| Direct impact of each choice | Every number is computed by tested code; cigarette equivalence at 22 µg/m³ ≈ 1 cigarette a day (Berkeley Earth); the AI only explains | `src/aqi.ts` (`cigarettesPerDay`), `src/impact.ts` |
| Families and communities | Vulnerable-member alerts; community actions such as not burning waste and carpools or school buses | `src/plan.ts` (`fallbackPlan`, prompt), `src/schemas.ts` |
| Follow-up questions | "Ask Saans" answers grounded in current air data, streamed as plain text | `src/plan.ts` (`askStream`), `src/llm.ts` (`streamText`) |

## AI explains, code computes

Every figure a user sees (AQI, PM2.5, clean-air windows, indoor PM2.5, CO2 saved, cigarette equivalents) comes from deterministic, unit-tested TypeScript. The model receives those numbers and is told to quote them verbatim. It writes the words; it does not do the maths.

```
Browser ──> POST /api/plan
              │
              ├──> Open-Meteo air + weather (cached 10 min per ~1 km cell)
              ├──> Deterministic metrics (AQI, windows, smog trap, indoor, CO2)
              ├──> Bedrock Nova (forced tool call, JSON Schema) → failover Gemini → Zod validation
              └──> Browser renders via textContent only
                     └── if every provider fails: rule-based plan (source: "fallback")
```

Provider failover (`src/llm.ts`) tries Amazon Bedrock first, then Google Gemini, then the rule-based plan. A malformed or invalid model answer also fails over to the next provider, and the UI badge shows which provider wrote the plan.

## Cloud and AI services

| Service | Use |
|---|---|
| Amazon Bedrock (Nova 2 Lite) | Primary model. Default `global.amazon.nova-2-lite-v1:0`, set with `BEDROCK_MODEL_ID`. Plans use a forced tool call whose input schema is the JSON Schema generated from the Zod schema; Q&A uses ConverseStream. |
| AWS Lambda + Function URL + Lambda Web Adapter | Production hosting in Mumbai (`ap-south-1`): Node.js 22, x86_64, 512 MB. The unchanged `node:http` server runs behind a public Function URL with response streaming. Scales to zero; pay per request. |
| AWS IAM | Lambda execution role, the only credential for Bedrock. No AWS keys in code or environment. Least privilege: CloudWatch Logs plus `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` on Nova 2 Lite and its global inference profile only. |
| Amazon CloudWatch Logs | Function logs. |
| Google Gemini API | Failover model. Default `gemini-3.5-flash-lite` (override with `GEMINI_MODEL`). Called via REST, no SDK. The key is a Lambda environment variable, encrypted at rest with KMS, server-side only. |
| Vertex AI | Optional keyless Gemini backend when `VERTEX_PROJECT` is set on Google Cloud Run. |
| Open-Meteo (Copernicus CAMS) | Air quality, weather, boundary layer height and geocoding. Free and keyless. |

## Architecture

```
src/
  server.ts     HTTP server (node:http), security headers, routing, compression, rate limit hook
  air.ts        Open-Meteo fetch, schema validation, caching, geocoding
  aqi.ts        Pure maths: AQI bands, smog trap, cigarettes, daytime windows, sliding window
  impact.ts     CO2 commute model and indoor PM2.5 mass balance
  plan.ts       Prompts, metrics assembly, AI plan, rule-based fallback, Q&A stream
  llm.ts        Provider failover: Bedrock → Gemini → rule-based
  bedrock.ts    Amazon Bedrock Converse client (IAM role auth, forced tool call for JSON)
  gemini.ts     Minimal Gemini REST client: Vertex or AI Studio, retries, timeouts
  schemas.ts    Zod schemas for requests, profile and AI output (also yields JSON Schema)
  cache.ts      TTL cache of promises with a size cap
  ratelimit.ts  Per-key token bucket
scripts/
  deploy-aws.mjs  Bundles with esbuild, then creates or updates the IAM role, Lambda and Function URL
  build-vercel.mjs  Vercel Build Output API v3 bundle
public/
  index.html    Single page, semantic landmarks and forms
  styles.css    Light and dark themes, responsive layout, reduced-motion support
  app.js        Vanilla ES module (`// @ts-check`), no framework
```

## API reference

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Liveness check. Returns `{ "ok": true }`. |
| GET | `/api/geocode?q=` | Place search (2–80 chars). Returns up to 5 results. |
| GET | `/api/air?lat=&lon=` | Current air, weather, 24-hour PM2.5 and best and worst 2-hour windows. |
| POST | `/api/plan` | Personalised plan with metrics. Body up to 4 KB, rate limited. |
| POST | `/api/ask` | Streamed `text/plain` answer to a question. Rate limited. |

Example `/api/plan` request body:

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

Errors are `{ "error": "..." }` with status 400, 404, 413, 415, 429 or 502.

## Efficiency

- Zero build step locally and on Cloud Run: Node 24 runs the TypeScript sources directly. The Lambda bundle is built with esbuild.
- Two runtime dependencies (`zod`, `@aws-sdk/client-bedrock-runtime`). No frontend framework; `public/app.js` is about 16 KB unminified.
- Static assets are an allowlist, read once at boot, pre-compressed with brotli and gzip, and served with ETag and 304 responses.
- JSON responses of 1 KB or more are brotli or gzip compressed.
- Promise-sharing TTL caches: concurrent requests share one upstream call, and failures are never cached. Air data lasts 10 minutes, geocoding 24 hours, plans 30 minutes.
- Coordinates snap to about 1 km, so nearby users hit the same cache entry.
- Upstream fetches run in parallel and have timeouts.
- The prompt omits the 24-hour hourly array to cut tokens.
- Q&A stops pulling tokens from the model when the client disconnects.
- Window search is a single O(n) pass with a running sum.

## Security

Summary of [SECURITY.md](SECURITY.md):

- Strict Content-Security-Policy (`script-src 'self'`, no inline code), HSTS, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy and Permissions-Policy (geolocation limited to self).
- Zod strict schemas on every body and query: unknown keys rejected, enums for profile fields, numeric ranges enforced.
- 4 KB request body cap.
- Per-IP token-bucket rate limiting on the AI endpoints.
- Static files come from an in-memory allowlist, so path traversal is not possible.
- All AI calls are server-side. Bedrock authenticates with the Lambda IAM role; the Gemini key goes in a request header, never in a URL.
- Prompt-injection defence: user text is length-limited, delimited, and declared as data in the system instruction.
- AI output is schema-validated and rendered with `textContent` only, never as HTML.
- Generic error messages; no stack traces reach clients.
- Container runs as the non-root `node` user.
- CI runs `npm audit` (production dependencies, high and above) and gitleaks.

## Accessibility (WCAG 2.2 AA)

- Skip link, landmarks (`header`, `main`, `footer`, `role="search"`) and labelled controls.
- Fieldsets with legends for each part of the household form.
- Results in `aria-live` regions with `aria-busy` while loading. Focus moves to the generated plan.
- AQI is never shown by colour alone: each level has a text label beside the colour swatch.
- The 24-hour PM2.5 chart has a "Show data table" alternative.
- Fully keyboard usable, with visible focus rings.
- `prefers-reduced-motion` and `prefers-color-scheme` (dark mode) supported.
- Layout works at 320 px with no horizontal scroll.
- The `lang` attribute follows the selected language.

## Testing

The suite uses Node's built-in test runner, so there are no test dependencies.

```bash
npm test                 # node --test
npm run test:coverage    # with coverage for src/
npm run typecheck        # tsc
npm run lint             # eslint
```

Coverage areas:

- AQI bands and boundaries; window search; impact maths (commute and indoor).
- Caches (TTL, in-flight sharing, failure eviction) and the rate limiter.
- Schemas, including strict rejection of unknown keys.
- Gemini client with mocked `fetch`: key sent in header, retry on transient errors.
- Fallback plan.
- Full HTTP server: security headers, compression, ETag, path traversal, 400 / 413 / 415 / 429 / 502 paths, and streaming.

CI (`.github/workflows/ci.yml`) runs lint, typecheck, tests, `npm audit` and gitleaks on every push and pull request to `main`.

## Run locally

Requires Node 24 or later.

```bash
npm install
cp .env.example .env     # set GEMINI_API_KEY (Google AI Studio key), or BEDROCK_MODEL_ID with AWS credentials
npm run dev
```

Open http://localhost:8080.

## Deploy

### AWS (production)

```bash
npm run deploy:aws       # needs AWS CLI v2, configured
```

The script (`scripts/deploy-aws.mjs`):

- bundles the sources with esbuild and zips them;
- creates or updates the IAM execution role (CloudWatch Logs plus Bedrock invoke on Nova 2 Lite only);
- creates or updates the Lambda function (Node.js 22, x86_64, 512 MB) with the Lambda Web Adapter layer;
- creates or updates the public Function URL with response streaming.

### Vercel

`npm run build:vercel && vercel deploy --prebuilt --prod` builds a single bundled Node function (Build Output API v3). It is no longer the production host.

### Containers (Cloud Run, App Runner)

The `Dockerfile` runs on any container host. For Cloud Run with Vertex AI, no API key is needed; the service account needs `roles/aiplatform.user`:

```bash
gcloud run deploy saans --source . --region asia-south1 --allow-unauthenticated \
  --set-env-vars VERTEX_PROJECT=<project>,VERTEX_LOCATION=global
```

## Limitations and honesty

- Model figures are indicative. The indoor model is steady-state, and the CO2 figures use average emission factors for Indian cities.
- Saans gives public-health information, not medical advice. Alerts point to a doctor for warning symptoms.
- The rate limiter and caches are per instance. On Lambda that means per execution environment; scaling out needs a shared store such as Redis.
- The fallback plan is English only.

## License

MIT
