# Code quality

Saans keeps one job per file and makes every quality rule mechanical: if a rule matters, a tool fails the build when it is broken. Application code in `src/`, `public/js/` and `scripts/` is linted with typescript-eslint's `strictTypeChecked` preset plus hard limits on file length, function length, complexity, nesting and parameter count. `tsc` type-checks everything in strict mode, including the browser JavaScript through `checkJs`. Prettier owns formatting. [test/conventions.test.ts](test/conventions.test.ts) reads the source as text and enforces the layering, logging, configuration and documentation rules that a linter cannot express. `npm run check` runs every gate locally, and the CI `quality` job runs the same gates on every push and pull request to `main`.

**Current results** (`npm run check`, 29 November 2026): Prettier, ESLint and `tsc` report no problems, and `npm run test:coverage` passes **328 tests in 76 suites with 99.66 % line, 96.52 % branch and 100.00 % function coverage** (thresholds 90 %, 80 % and 90 %; details in [TESTING.md](TESTING.md#coverage)).

## Module map

Every module has one job, and the conventions test requires each file to state it in a purpose comment at the top.

### Server (`src/`)

| Module                               | Its one job                                                                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| [src/server.ts](src/server.ts)       | Composition root: the route table, the single `handle()` entry point and `start()`, the process wiring (listen, `SIGTERM`).       |
| [src/http.ts](src/http.ts)           | HTTP primitives: security headers, `HttpError`, JSON responses with compression, the 4 KB body reader, Zod validation, client IP. |
| [src/static.ts](src/static.ts)       | Loads `public/` once at boot (hash, brotli, gzip) and serves it from memory.                                                      |
| [src/config.ts](src/config.ts)       | Reads and validates the environment once, at startup.                                                                             |
| [src/log.ts](src/log.ts)             | Structured JSON log lines.                                                                                                        |
| [src/cache.ts](src/cache.ts)         | TTL cache of promises with an LRU size cap.                                                                                       |
| [src/ratelimit.ts](src/ratelimit.ts) | Per-key token bucket.                                                                                                             |
| [src/air.ts](src/air.ts)             | Open-Meteo client: fetches, validates, derives and caches air, weather and geocoding data.                                        |
| [src/aqi.ts](src/aqi.ts)             | Pure air-quality maths: AQI bands, smog trap, cigarette equivalence, cleanest and worst windows.                                  |
| [src/impact.ts](src/impact.ts)       | Pure impact models: commute CO2 and the indoor PM2.5 mass balance.                                                                |
| [src/metrics.ts](src/metrics.ts)     | Combines the impact models into one household's metrics.                                                                          |
| [src/schemas.ts](src/schemas.ts)     | Zod schemas for every request and for the AI plan (and the plan's JSON Schema, generated from Zod).                               |
| [src/prompts.ts](src/prompts.ts)     | System prompt and the plan and question prompt builders.                                                                          |
| [src/fallback.ts](src/fallback.ts)   | Deterministic rule-based plan, used when no model answers.                                                                        |
| [src/stream.ts](src/stream.ts)       | Writes a model's token stream to the response, capped at 4,000 characters and failure-tolerant.                                   |
| [src/plan.ts](src/plan.ts)           | Orchestration: metrics, prompt, provider failover, validation, fallback, and the plan cache.                                      |

### Model providers (`src/llm/`)

| Module                                   | Its one job                                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [src/llm/types.ts](src/llm/types.ts)     | The provider contract (`Provider`, `Prompt`, `StructuredPrompt`), `LlmError` and the shared model limits.                |
| [src/llm/bedrock.ts](src/llm/bedrock.ts) | Amazon Bedrock Converse client (SDK imported lazily on first use): a forced tool call for JSON, ConverseStream for text. |
| [src/llm/gemini.ts](src/llm/gemini.ts)   | Gemini REST client: AI Studio key or Vertex AI token, retries on transient errors, server-sent-event parsing.            |
| [src/llm/index.ts](src/llm/index.ts)     | Builds the provider list from what is configured and runs the failover.                                                  |

### Browser (`public/js/`)

| Module                                           | Its one job                                                                 |
| ------------------------------------------------ | --------------------------------------------------------------------------- |
| [public/js/main.js](public/js/main.js)           | Entry point: wires events and page state.                                   |
| [public/js/api.js](public/js/api.js)             | `fetch` helpers and the streamed-text reader.                               |
| [public/js/profile.js](public/js/profile.js)     | Pure builders from the household form to the request body.                  |
| [public/js/views.js](public/js/views.js)         | Renders the air card and the place results.                                 |
| [public/js/plan-view.js](public/js/plan-view.js) | Renders the personalised plan and the "Your impact in numbers" cards.       |
| [public/js/chart.js](public/js/chart.js)         | Inline SVG PM2.5 chart and its data-table alternative.                      |
| [public/js/format.js](public/js/format.js)       | Pure formatting helpers. No DOM access, so Node tests import them directly. |
| [public/js/dom.js](public/js/dom.js)             | DOM helpers that only ever append text as text nodes.                       |
| [public/js/types.js](public/js/types.js)         | JSDoc typedefs that mirror the API responses.                               |

### Scripts (`scripts/`)

| Module                                             | Its one job                                            |
| -------------------------------------------------- | ------------------------------------------------------ |
| [scripts/deploy-aws.ts](scripts/deploy-aws.ts)     | Orchestrates the AWS deployment.                       |
| [scripts/aws/cli.ts](scripts/aws/cli.ts)           | AWS CLI wrapper: JSON in, JSON out.                    |
| [scripts/aws/config.ts](scripts/aws/config.ts)     | Deployment constants.                                  |
| [scripts/aws/iam.ts](scripts/aws/iam.ts)           | Least-privilege execution role.                        |
| [scripts/aws/lambda.ts](scripts/aws/lambda.ts)     | Lambda function and its public streaming Function URL. |
| [scripts/aws/package.ts](scripts/aws/package.ts)   | esbuild bundle and zip archive.                        |
| [scripts/build-vercel.ts](scripts/build-vercel.ts) | Vercel Build Output API v3 bundle.                     |

The request flow and API reference are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Provider contract (`src/llm/`)

Every model provider implements one small contract, declared once in [src/llm/types.ts](src/llm/types.ts):

| Member                                   | Contract                                                                                                                                       |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`                                | Exported by each provider module. `true` only when its configuration is present (`BEDROCK_MODEL_ID`, or `VERTEX_PROJECT` or `GEMINI_API_KEY`). |
| `generateJson(prompt: StructuredPrompt)` | Returns the model's JSON for `prompt.jsonSchema` as `unknown`: the caller must validate it.                                                    |
| `streamText(prompt: Prompt)`             | An async generator of plain-text deltas.                                                                                                       |
| `LlmError`                               | The error for provider-level failures (bad status, empty or malformed output). Logged, never sent to clients.                                  |

[src/llm/index.ts](src/llm/index.ts) composes the enabled providers in priority order (Bedrock, then Gemini) and offers the rest of the app two functions:

- `generateStructured(prompt, parse)` runs `parse` inside the failover loop, so an answer that fails validation moves on to the next provider exactly like a network error does.
- `streamText(prompt)` commits to the first provider that yields a first chunk. A later failure propagates, because the client already holds partial text.

Providers never import each other or anything above them (server, HTTP, static assets, orchestration); the conventions test fails if one does. Adding a provider takes one new module that satisfies `Provider`, its name in the `ProviderName` union, and one entry in the provider list. The failover loop does not change.

## Composition root

[src/server.ts](src/server.ts) is the only module where the layers meet. It loads the static assets, creates the AI rate limiter, and maps each `METHOD /path` key of a read-only route table to a small handler that validates input with a schema from [src/schemas.ts](src/schemas.ts), calls the domain (`getAir`, `geocode`, `generatePlan`, `askStream`) and writes the response. `handle()` is the single request entry point for the Node server, the Lambda and Vercel bundles and the integration tests, so every deployment shares the same headers, validation and error mapping. `start(port)` holds the process wiring (listen, and on `SIGTERM` stop accepting connections and exit once in-flight requests finish); the `import.meta.main` block only calls it, so the integration suite tests the shutdown path too. Only `server.ts` imports `static.ts` (checked by the conventions test).

## SOLID in practice

| Principle             | How it shows up                                                                                                                                                                                                                                                                                                              | Where                                                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Single responsibility | One job per module (see the module map). HTTP primitives, static serving, configuration, logging, maths, prompts and providers are separate files, and the size limits (150 lines per file, 40 per function) keep them small.                                                                                                | [module map](#module-map), [eslint.config.js](eslint.config.js)                                                                |
| Open/closed           | A new provider is a new module plus one list entry; the failover loop is untouched. A new endpoint is one entry in the route table; `handle()` is untouched.                                                                                                                                                                 | [src/llm/index.ts](src/llm/index.ts), [src/server.ts](src/server.ts)                                                           |
| Liskov substitution   | Bedrock and Gemini are interchangeable behind `Provider`. The failover tests give both the same prompt and `parse` function and get the same `{ provider, data }` result shape from either.                                                                                                                                  | [src/llm/types.ts](src/llm/types.ts), [test/llm.test.ts](test/llm.test.ts)                                                     |
| Interface segregation | `Prompt` and `StructuredPrompt` are separate, so only structured calls must carry a JSON Schema. Browser formatting (`format.js`) is split from DOM code (`dom.js`, `views.js`, `plan-view.js`), so Node tests import it without a DOM.                                                                                      | [src/llm/types.ts](src/llm/types.ts), [public/js/format.js](public/js/format.js)                                               |
| Dependency inversion  | `plan.ts` depends on `generateStructured` and `streamText`, never on a vendor SDK, and injects validation as the `parse` callback. Factories receive their collaborators: the cache and rate limiter take an injectable `now`, and `loadAssets` takes its directory, so tests run them without clocks or the real `public/`. | [src/plan.ts](src/plan.ts), [src/cache.ts](src/cache.ts), [src/ratelimit.ts](src/ratelimit.ts), [src/static.ts](src/static.ts) |

## Layering and repository rules

These rules are tests in [test/conventions.test.ts](test/conventions.test.ts), so `npm test` fails the moment one is broken.

| Rule                                                                                                                   | Why                                                       | Test                                                                    |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------- |
| `src/llm/*` never imports `server.ts`, `http.ts`, `static.ts` or `plan.ts`                                             | Providers stay independent of transport and orchestration | "llm providers never import server, http, static or plan"               |
| `aqi.ts`, `impact.ts`, `cache.ts` and `ratelimit.ts` import nothing from `src/` except `aqi.ts`, which imports nothing | Domain maths stays pure and trivially testable            | "pure modules import only aqi.ts from src"                              |
| Only `server.ts` imports `static.ts`                                                                                   | The composition root alone knows how assets are served    | "only server.ts imports static.ts"                                      |
| `process.env` is read only in `src/config.ts`                                                                          | One validated, typed configuration                        | "reads process.env only in src/config.ts"                               |
| No `console` in `src/` or `public/js/`                                                                                 | All output goes through the structured logger             | "has no console usage in src or public/js" (and ESLint `no-console`)    |
| No TODO, FIXME, XXX or HACK markers                                                                                    | No deferred work hidden in comments                       | "has no TODO/FIXME/XXX/HACK markers" (and ESLint `no-warning-comments`) |
| No `innerHTML`, `eval(`, `new Function` or `style=` in `public/`                                                       | An XSS-safe front end that works under the strict CSP     | "front end avoids innerHTML, eval, new Function and inline styles"      |
| Every source, script and front-end file opens with a purpose comment                                                   | Each file states its one job                              | "every source, script and front-end file opens with a purpose comment"  |
| Every front-end module starts with `// @ts-check`                                                                      | Browser code is type-checked                              | "every front-end module starts with // @ts-check"                       |
| Every exported function in `src/` has a JSDoc block                                                                    | The module API is documented                              | "every exported function in src has a JSDoc block"                      |

## Lint policy

[eslint.config.js](eslint.config.js) (ESLint 9 flat config, typescript-eslint 8):

| Rule or preset                                     | Setting                                                                                                                                                                                           | Applies to                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| typescript-eslint `strictTypeChecked`              | Type-aware through `projectService`. Includes `no-explicit-any`, `no-non-null-assertion`, `no-floating-promises`, `no-misused-promises`, the `no-unsafe-*` family and `no-unnecessary-condition`. | `src/**/*.ts`, `public/**/*.js`, `scripts/**/*.ts` |
| typescript-eslint `strict`                         | Includes `no-explicit-any` and `no-non-null-assertion`.                                                                                                                                           | `test/**/*.ts`, root `*.js`                        |
| `@eslint/js` `recommended`                         | Base JavaScript rules.                                                                                                                                                                            | All files                                          |
| `max-lines`                                        | 150 per file, blank lines and comments excluded.                                                                                                                                                  | Application code                                   |
| `max-lines-per-function`                           | 40, blank lines and comments excluded.                                                                                                                                                            | Application code                                   |
| `complexity`                                       | 10.                                                                                                                                                                                               | Application code                                   |
| `max-depth`                                        | 3.                                                                                                                                                                                                | Application code                                   |
| `max-params`                                       | 4.                                                                                                                                                                                                | Application code                                   |
| `no-console`                                       | Error. Switched off only for `scripts/`, which report deploy progress on the terminal.                                                                                                            | `src/`, `public/`                                  |
| `no-warning-comments`                              | Error on comments that start with TODO, FIXME or XXX.                                                                                                                                             | Application code                                   |
| `@typescript-eslint/restrict-template-expressions` | Only numbers may be interpolated without an explicit conversion.                                                                                                                                  | Application code                                   |
| `eqeqeq`                                           | Always, except `== null`.                                                                                                                                                                         | All files                                          |
| `@typescript-eslint/no-unused-vars`                | Error; names starting with `_` are exempt.                                                                                                                                                        | All files                                          |
| `linterOptions.noInlineConfig`                     | `true`: inline `eslint-disable` and rule comments have no effect, so no rule can be switched off inside a file.                                                                                   | All files                                          |
| `linterOptions.reportUnusedDisableDirectives`      | Error.                                                                                                                                                                                            | All files                                          |

## TypeScript strictness

[tsconfig.json](tsconfig.json) is the single source of truth for `src`, `test`, `scripts` and `public/**/*.js`:

| Flag                                       | Effect                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `strict`                                   | All strict checks, including `strictNullChecks` and `noImplicitAny`.                        |
| `noUncheckedIndexedAccess`                 | Indexed reads are typed `T \| undefined` and must be handled.                               |
| `noImplicitReturns`                        | Every code path returns a value.                                                            |
| `noImplicitOverride`                       | Overrides must say `override`.                                                              |
| `noUnusedLocals`, `noUnusedParameters`     | Dead code is a type error.                                                                  |
| `noFallthroughCasesInSwitch`               | No accidental `switch` fallthrough.                                                         |
| `forceConsistentCasingInFileNames`         | Import paths match on-disk casing, so a build that works on Windows also works on Linux CI. |
| `erasableSyntaxOnly`                       | Only syntax that Node can strip: no enums, namespaces or parameter properties.              |
| `verbatimModuleSyntax`                     | Type-only imports must be written `import type`.                                            |
| `allowImportingTsExtensions` with `noEmit` | Imports use real `.ts` paths and Node runs the sources directly; `tsc` only checks.         |
| `allowJs` with `checkJs`                   | The browser modules in `public/js` are type-checked from their JSDoc annotations.           |

## Formatting and the CI gate

- Prettier 3 formats the code and the documentation ([.prettierrc.json](.prettierrc.json): `printWidth` 120, `trailingComma: "all"`; [.prettierignore](.prettierignore) skips only `node_modules`, `coverage`, `.vercel` and the lockfile), and [.editorconfig](.editorconfig) fixes UTF-8, LF line endings, two-space indentation and a final newline.
- `npm run check` runs `format:check`, `lint`, `typecheck` and `test:coverage` in that order and stops at the first failure.
- [.github/workflows/ci.yml](.github/workflows/ci.yml), job `quality` on Node 24: `npm ci`, `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm run test:coverage`. The `audit` and `secrets` jobs add `npm audit --omit=dev --audit-level=high` and gitleaks.

## Structured logging

[src/log.ts](src/log.ts) writes one JSON object per line (`level`, `message`, ISO `time`, then the event's fields) to stdout for `info` and `warn` and to stderr for `error`. CloudWatch and Cloud Logging parse these lines natively. `errorFields()` reduces any thrown value to `{ error, name }`, so request bodies, headers and stack traces never reach the logs. [test/log.test.ts](test/log.test.ts) checks the line format and the stream routing.

## Typed configuration

[src/config.ts](src/config.ts) declares the whole environment as one Zod schema: `PORT` is coerced to an integer from 1 to 65,535 (default 8080), `GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`, `VERTEX_LOCATION` defaults to `global`, and `GEMINI_API_KEY`, `VERTEX_PROJECT` and `BEDROCK_MODEL_ID` are optional, with blank values treated as unset. `config` is parsed once when the module loads, so an invalid value stops the process before the server listens. The `Config` type is inferred from the schema, so the types and the validation cannot drift apart. [test/config.test.ts](test/config.test.ts) loads the module in a fresh process for each scenario.

## Error handling

- `HttpError` (status plus a client-safe message) is the only error whose message reaches a client ([src/http.ts](src/http.ts)).
- `UpstreamError` ([src/air.ts](src/air.ts)) and `LlmError` ([src/llm/types.ts](src/llm/types.ts)) are logged and mapped to a generic `502` in `handle()`.
- `generatePlan` never throws for model failures: it logs a warning and returns the rule-based plan ([src/plan.ts](src/plan.ts)).

## Documentation policy

- The conventions test requires every source, script and front-end file to start with a comment stating its purpose, and every exported function in `src/` to carry a JSDoc block. Tags are used where they add information: `@throws` on `readJson`, `validate` and `fetchAir`, `@example` on `categorize`, `commuteImpact` and `computeMetrics`.
- Browser modules start with `// @ts-check` and declare their types in JSDoc, which `tsc` checks through `checkJs`. Shared response shapes are typedefs in [public/js/types.js](public/js/types.js).
- Architecture and API: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Security policy and threat model: [SECURITY.md](SECURITY.md).

## Enforced by

- **`npm run lint`** ([eslint.config.js](eslint.config.js)): strict type-checked rules and the size and complexity limits. CI `quality` job, step `npm run lint`.
- **`npm run typecheck`** ([tsconfig.json](tsconfig.json)): strict types for `src`, `test`, `scripts` and the checked browser JavaScript. CI step `npm run typecheck`.
- **`npm run format:check`** ([.prettierrc.json](.prettierrc.json)): any unformatted file fails. CI step `npm run format:check`.
- **[test/conventions.test.ts](test/conventions.test.ts)**: layering, `process.env` access, console use, comment markers, unsafe DOM patterns, file headers and JSDoc. Runs in `npm test` and in the CI step `npm run test:coverage`.
- **`npm run check`**: all of the above in one local command.
