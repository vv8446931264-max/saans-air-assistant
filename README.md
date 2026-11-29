# Saans: Urban Air Quality Assistant

> _Saans_ means "breath" in Hindi. Saans turns live city air data into a personalised, quantified plan for families living through winter smog.

**Live demo (AWS):** https://55qzvqnie6goa3r5cumm6qly7a0waphk.lambda-url.ap-south-1.on.aws

![CI](https://github.com/vv8446931264-max/saans-air-assistant/actions/workflows/ci.yml/badge.svg)

> "Create a GenAI-powered assistant that helps families and communities navigate severe winter smog and urban air pollution. The application should suggest low-emission daily routines, indoor air quality hacks, and sustainable alternatives tailored to their location and lifestyle, while clearly explaining the direct impact of their choices."
>
> Google PromptWars, Challenge 6

## Evaluation guide

Each judged criterion has an evidence document that maps every claim to the files that implement it and the tests, lint rules or CI steps that enforce it.

| Criterion                   | Evidence                                     | What it covers                                                                                                    |
| --------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Code quality                | [CODE_QUALITY.md](CODE_QUALITY.md)           | Module map, provider contract, SOLID, layering rules, lint and TypeScript policy, CI gate                         |
| Security                    | [SECURITY.md](SECURITY.md)                   | Controls in place (headers, limits, timeouts, 405) and a threat model mapping each threat to its control and test |
| Efficiency                  | [EFFICIENCY.md](EFFICIENCY.md)               | Request-path costs, caches, upstream and AI cost, payload and front-end sizes                                     |
| Testing                     | [TESTING.md](TESTING.md)                     | Test pyramid, what each suite proves, test doubles, coverage gates and current numbers                            |
| Accessibility               | [ACCESSIBILITY.md](ACCESSIBILITY.md)         | WCAG 2.2 AA criteria mapped to code, live regions, focus, adaptations and automated checks                        |
| Problem statement alignment | [PROBLEM_ALIGNMENT.md](PROBLEM_ALIGNMENT.md) | Each clause of the challenge mapped to a feature, with a worked example and how GenAI is used                     |

## How Saans answers the challenge

| Requirement                        | Feature                                                                                                                                                                                              | Where in code                                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Severe winter smog                 | Live CAMS PM2.5 and US AQI from Open-Meteo; smog-trap flag when wind is below 7 km/h and the boundary layer is below 300 m                                                                           | `src/air.ts`, `src/aqi.ts` (`isSmogTrap`, `SMOG_TRAP`)                                       |
| Low-emission daily routines        | Plan schedules outdoor time into the cleanest 2-hour daytime window and keeps people indoors during the worst window                                                                                 | `src/aqi.ts` (`findWindow`, single-pass sliding window), `src/fallback.ts`, `src/prompts.ts` |
| Indoor air quality hacks           | Indoor PM2.5 from a mass-balance model, C_in = P·a·C_out / (a + k + CADR/V), with and without a purifier and with windows open                                                                       | `src/impact.ts` (`indoorScenarios`)                                                          |
| Sustainable alternatives           | Commute swaps with kg CO2 saved per week and per year; cooking and heating fuel advice                                                                                                               | `src/impact.ts` (`commuteImpact`), `src/metrics.ts`                                          |
| Tailored to location and lifestyle | Place search and browser geolocation; household profile (children, older adults, respiratory conditions, pregnancy), commute, room size, purifier, cooking and heating fuel, activities; 7 languages | `src/air.ts` (`geocode`), `src/schemas.ts` (`profileSchema`), `public/index.html`            |
| Direct impact of each choice       | Every figure is computed by tested code. Cigarette equivalence uses 22 µg/m³ ≈ 1 cigarette a day (Berkeley Earth). The AI only explains                                                              | `src/aqi.ts` (`cigarettesPerDay`), `src/impact.ts`, `src/metrics.ts`                         |
| Families and communities           | Alerts for vulnerable members; community actions such as not burning waste and carpools or school buses                                                                                              | `src/fallback.ts`, `src/prompts.ts`, `src/schemas.ts`                                        |
| Follow-up questions                | "Ask Saans" answers grounded in current air data, streamed as plain text                                                                                                                             | `src/plan.ts` (`askStream`), `src/llm/index.ts` (`streamText`)                               |

## AI explains, code computes

Every figure a user sees (AQI, PM2.5, clean-air windows, indoor PM2.5, CO2 saved, cigarette equivalents)
comes from deterministic, unit-tested TypeScript. The model receives those numbers and is told to quote
them. It writes the words; it does not do the maths.

```
Browser ──> POST /api/plan
              │
              ├──> Open-Meteo air + weather (cached 10 min per ~1 km cell)
              ├──> Deterministic metrics (AQI, windows, smog trap, indoor, CO2)
              ├──> Bedrock (forced tool call, JSON Schema) → Gemini on failure → Zod validation
              └──> Browser renders via textContent only
                     └── if every provider fails: rule-based plan (source: "fallback")
```

Provider failover (`src/llm/index.ts`) tries Amazon Bedrock first, then Google Gemini, then the rule-based
plan. A malformed or invalid model answer also fails over to the next provider. The response's `source`
field (`"bedrock"`, `"gemini"` or `"fallback"`) shows which one wrote the plan, and the UI badge shows it too.

## Cloud and AI services

| Service                                        | Use                                                                                                                                                                                                                                                       |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Amazon Bedrock (Nova 2 Lite)                   | Primary model. Default `global.amazon.nova-2-lite-v1:0`, set with `BEDROCK_MODEL_ID`. Plans use a forced tool call whose input schema is the JSON Schema generated from the Zod schema; questions use ConverseStream.                                     |
| AWS Lambda + Function URL + Lambda Web Adapter | Production hosting in Mumbai (`ap-south-1`): Node.js 22, x86_64, 512 MB. The unchanged `node:http` server runs behind a public Function URL with response streaming. Scales to zero; pay per request.                                                     |
| AWS IAM                                        | Lambda execution role, the only credential for Bedrock. No AWS keys in code or environment. Least privilege: CloudWatch Logs plus `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` on Nova 2 Lite and its global inference profile only. |
| Amazon CloudWatch Logs                         | Structured JSON function logs.                                                                                                                                                                                                                            |
| Google Gemini API                              | Failover model. Default `gemini-3.5-flash-lite` (override with `GEMINI_MODEL`). Called via REST, no SDK. On Lambda the key is an environment variable, encrypted at rest with KMS, and is sent server-side only.                                          |
| Vertex AI                                      | Keyless Gemini backend when `VERTEX_PROJECT` is set (Google Cloud Run, service account).                                                                                                                                                                  |
| Open-Meteo (Copernicus CAMS)                   | Air quality, weather, boundary layer height and geocoding. Free and keyless.                                                                                                                                                                              |

## Architecture

```
src/
  server.ts        Routes; handle() is the single request entry point, start() the process wiring
  http.ts          Security headers, HttpError, JSON in and out, Zod validation, client IP
  static.ts        public/ loaded at boot, hashed, brotli and gzip pre-compressed, served from memory
  config.ts        Environment validated with Zod at startup; bad config fails fast
  log.ts           Structured JSON logs (CloudWatch, Cloud Logging)
  air.ts           Open-Meteo fetch and validation, caching, geocoding
  aqi.ts           Pure maths: AQI bands, smog trap, cigarettes, daytime windows
  impact.ts        CO2 commute model and indoor PM2.5 mass balance
  metrics.ts       Household impact numbers, computed in code
  schemas.ts       Zod schemas for requests, profile and AI output (also yields JSON Schema)
  prompts.ts       System prompt and plan or question prompt builders (tagged data, injection defence)
  fallback.ts      Rule-based plan used when no AI provider answers
  plan.ts          Orchestration: metrics, prompt, LLM failover, validation, fallback, 30-min plan cache
  cache.ts         TTL cache of promises with a size cap
  ratelimit.ts     Per-key token bucket
  llm/
    types.ts       Provider contract, LlmError, shared constants
    bedrock.ts     Amazon Bedrock Converse client (IAM role, forced tool call for JSON)
    gemini.ts      Gemini REST client: AI Studio key or Vertex AI, retries, timeouts
    index.ts       Failover: Bedrock, then Gemini
public/
  index.html       Single page with semantic landmarks and labelled forms
  styles.css       Light and dark themes, responsive layout, reduced-motion support
  favicon.svg
  js/              Vanilla ES modules with // @ts-check and JSDoc, loaded with modulepreload
    main.js        Entry point: events and page state
    api.js         Fetch helpers and the streamed-text reader
    profile.js     Form to request body
    views.js       Renders the air card, places and plan
    chart.js       Inline SVG PM2.5 chart and data table
    format.js      Pure formatting helpers (Node-testable)
    dom.js         DOM helpers (text as text nodes only)
    types.js       Shared JSDoc typedefs that mirror the API
scripts/
  deploy-aws.ts    Bundles with esbuild, zips with fflate, creates or updates the IAM role, Lambda and Function URL
  build-vercel.ts  Vercel Build Output API v3 bundle (build target, not production)
test/              node:test suites for the server, plan, LLM, schemas and domain modules; test/frontend for the UI
```

The full architecture, request flow and API reference are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## API reference

| Method | Path                 | Description                                                                |
| ------ | -------------------- | -------------------------------------------------------------------------- |
| GET    | `/api/health`        | Liveness check. Returns `{ "ok": true }`.                                  |
| GET    | `/api/geocode?q=`    | Place search (2–80 characters). Returns up to 5 results.                   |
| GET    | `/api/air?lat=&lon=` | Current air, weather, 24-hour PM2.5 and best and worst 2-hour windows.     |
| POST   | `/api/plan`          | Personalised plan with computed metrics. Body up to 4 KB, rate limited.    |
| POST   | `/api/ask`           | Streamed `text/plain` answer to a question. Body up to 4 KB, rate limited. |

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

Errors are `{ "error": "..." }` with status 400, 404, 405 (with an `Allow` header), 413, 415, 429 or 502. Validation is strict: unknown keys are rejected.

## Efficiency

- No build step for local development or the container: Node 24 runs the TypeScript sources directly. Only the Lambda and Vercel bundles are built with esbuild.
- Two runtime dependencies (`zod`, `@aws-sdk/client-bedrock-runtime`). The Bedrock SDK is imported lazily on first use, so a process that never calls Bedrock never loads it. No frontend framework.
- Static assets are read once at boot, pre-compressed with brotli and gzip, and served with ETag and 304 responses.
- JSON responses of 1 KB or more are brotli or gzip compressed.
- Promise-sharing TTL caches with LRU eviction: concurrent requests share one upstream call, and failures are never cached. Air data lasts 10 minutes, geocoding 24 hours, plans 30 minutes.
- Coordinates snap to about 1 km so nearby users share a cache entry; upstream fetches run in parallel with timeouts.
- The prompt omits the 24-hour hourly array to cut tokens.
- Q&A stops pulling tokens from the model when the client disconnects.
- Window search is a single O(n) pass with a running sum.

## Security

Summary of [SECURITY.md](SECURITY.md):

- Strict Content-Security-Policy (`script-src 'self'`, no inline code), HSTS, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy, Permissions-Policy (geolocation limited to self), and same-origin Cross-Origin-Opener and Cross-Origin-Resource policies.
- Zod strict schemas on every body and query: unknown keys rejected, enums for profile fields, numeric ranges enforced. Configuration is validated at startup.
- 4 KB request body cap, 16 KB header cap, and header, keep-alive and request timeouts on the server.
- Per-IP token-bucket rate limiting: a strict limiter on the AI endpoints and a looser separate one on the read endpoints (`/api/air`, `/api/geocode`).
- A known path with the wrong method gets `405` with an `Allow` header.
- Streamed answers are cut off at 4,000 characters.
- Static files come from an in-memory allowlist built at boot, so path traversal is not possible.
- All AI calls are server-side. Bedrock authenticates with the Lambda IAM role; the Gemini key goes in a request header, never in a URL.
- Prompt-injection defence: user text is length-limited, delimited, and declared as data in the system instruction.
- AI output is schema-validated and rendered with `textContent` only, never as HTML.
- Generic error messages; no stack traces reach clients. Structured logs never include request bodies or secrets.
- Container runs as the non-root `node` user.
- CI runs `npm audit` (production dependencies, high and above) and gitleaks.

## Accessibility (WCAG 2.2 AA)

- Skip link, landmarks (`header`, `main`, `footer`, `role="search"`) and labelled controls.
- Fieldsets with legends for each part of the household form.
- Air updates are announced through a `role="status"` line and answers through an `aria-live` region, with `aria-busy` while loading. Focus moves to the generated plan heading, and to the air heading after a place is chosen.
- AQI is never shown by colour alone: each level has a text label beside the colour swatch.
- The 24-hour PM2.5 chart has a "Show data table" alternative.
- Fully keyboard usable with visible focus rings; `prefers-reduced-motion` and dark mode supported; layout works at 320 px with no horizontal scroll.
- `lang` is set on the AI-written plan text and the streamed answer in the selected language.
- An axe-core audit of the rendered page reports 0 violations.

## Code quality

- **Strict TypeScript everywhere.** `strict`, `noUncheckedIndexedAccess`, `noImplicitReturns`, `noUnusedLocals` and `noUnusedParameters` apply to `src`, `test` and `scripts`. Browser modules in `public/js` are checked JavaScript (`checkJs`) with JSDoc types. `tsconfig.json` is the single source of truth.
- **Prettier** for formatting (`format:check` in CI) and **ESLint** with typescript-eslint for linting.
- **Structured logging and single-responsibility modules.** `src/log.ts` writes one JSON line per event, without request bodies. Routes, HTTP primitives, static assets, configuration, domain maths and LLM providers each live in their own module behind a clear contract.
- **One command for every gate.** `npm run check` runs formatting, lint, typecheck and the coverage gates.

## Testing

The suite uses Node's built-in test runner, so the runner needs no dependency (the browser tests use the `jsdom` and `axe-core` dev dependencies). The current suite has 328 tests in 76 suites, all passing, with 99.66 % line, 96.52 % branch and 100.00 % function coverage (`npm run test:coverage`, 29 November 2026). Details are in [TESTING.md](TESTING.md).

```bash
npm test                 # node --test (328 tests)
npm run test:coverage    # coverage gates: lines ≥ 90%, branches ≥ 80%, functions ≥ 90%
npm run typecheck        # tsc (strict, includes scripts and checked JavaScript)
npm run lint             # ESLint
npm run format:check     # Prettier
npm run check            # all of the above
```

Coverage areas:

- AQI bands, window search, impact maths, caches (TTL, in-flight sharing, failure eviction), the rate limiter, and strict schemas that reject unknown keys.
- LLM providers with mocked `fetch`: Bedrock forced tool call and streaming, Gemini key sent in a header with retries, and failover in both directions.
- Plan orchestration: provider reported as `source`, plan cache, and the rule-based fallback.
- Full HTTP server: security headers, compression, ETag, path traversal, 400 / 413 / 415 / 429 / 502 paths, streaming (including a model failure mid-answer), Open-Meteo gaps and format changes, and `start()` with its graceful `SIGTERM` shutdown.
- Frontend tests in `test/frontend`: formatting helpers, the profile builder, the `fetch` and streaming client, the DOM helpers, the air, plan and chart renderers, and a static accessibility check of `index.html`. jsdom tests boot the real page (`main.js`) with a mocked `fetch` to check focus and announcements, and run an axe-core audit of the rendered page with 0 violations.

## Run locally

Requires Node 24 or later.

```bash
npm install
cp .env.example .env     # set GEMINI_API_KEY (Google AI Studio key), or BEDROCK_MODEL_ID with AWS credentials
npm run dev              # then open http://localhost:8080
```

## Deploy

### AWS (production)

```bash
npm run deploy:aws       # needs AWS CLI v2, configured
```

The script (`scripts/deploy-aws.ts`) bundles the sources with esbuild, zips them with fflate together with `public/`, then creates or updates the IAM execution role (CloudWatch Logs plus Bedrock invoke on Nova 2 Lite only), the Lambda function (Node.js 22, x86_64, 512 MB, Lambda Web Adapter layer) and the public Function URL with response streaming.

### Vercel (build target, not production)

`npm run build:vercel && vercel deploy --prebuilt --prod` packages the app as a single bundled Node function (Build Output API v3). Production runs on AWS.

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
- The rule-based fallback plan is English only.

## License

MIT
