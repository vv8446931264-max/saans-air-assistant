# Efficiency

Saans does the least work it can per request and pays its fixed costs once. Static assets are compressed at boot and served from memory with ETags. Upstream data and AI plans are cached as shared promises, so concurrent users never duplicate an upstream call and failures are never cached. Coordinates snap to a ~1 km grid so neighbours share cache entries. Every number is computed in closed form or in a single linear pass. Prompts carry only what the model needs, and the default models are the "Lite" tiers of each provider. There is no framework, no client-side dependency, and no build step outside the two deployment bundles. The sizes below were measured from this repository with Node's zlib at the same default settings that [src/static.ts](src/static.ts) and [src/http.ts](src/http.ts) use.

## Request path costs

| Request                                            | Hot path (cache hit)                                                                                                               | On a miss                                                                                                                           | Code                                                             |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `GET /`, `/styles.css`, `/js/*.js`, `/favicon.svg` | One `Map` lookup, then a buffer that was brotli- or gzip-compressed at boot. A matching `If-None-Match` gets a `304` with no body. | Not applicable: there is no disk read or compression at request time.                                                               | [src/static.ts](src/static.ts)                                   |
| `GET /api/air?lat=&lon=`                           | Zod-validated query, cache lookup on the snapped ~1 km cell, compressed JSON.                                                      | Two Open-Meteo requests in parallel (8 s timeout each), Zod validation of both responses, linear derivations over 24 hourly points. | [src/air.ts](src/air.ts), [src/aqi.ts](src/aqi.ts)               |
| `GET /api/geocode?q=`                              | Cache hit on the lower-cased query. `Cache-Control: public, max-age=86400` also lets browsers and CDNs reuse the answer.           | One Open-Meteo request limited to five results.                                                                                     | [src/air.ts](src/air.ts), [src/server.ts](src/server.ts)         |
| `POST /api/plan`                                   | Body capped at 4,096 bytes; validation; rate-limit check; air cache; closed-form metrics; plan-cache hit, so no model call.        | One model call (Bedrock). Gemini is called only if Bedrock fails, and the rule-based plan only if both fail.                        | [src/plan.ts](src/plan.ts), [src/llm/index.ts](src/llm/index.ts) |
| `POST /api/ask`                                    | Same checks as `/api/plan`, then tokens are written to the client as they arrive.                                                  | One streaming model call. Reading stops as soon as the client disconnects.                                                          | [src/server.ts](src/server.ts), [src/plan.ts](src/plan.ts)       |

## Caches

The air, geocoding and plan caches are [`createCache`](src/cache.ts) instances: they store the **promise**, so concurrent requests for the same key share one upstream call, and a rejected promise is evicted so a failure is never served from cache. At the size cap the least recently used entry is evicted: a hit re-inserts the key into the `Map`, so insertion order tracks recency.

| Cache                  | Key                                                        | Lifetime                                        | Max entries                        | Code                                   |
| ---------------------- | ---------------------------------------------------------- | ----------------------------------------------- | ---------------------------------- | -------------------------------------- |
| Air reports            | Snapped `lat,lon` (two decimals, about 1.1 km)             | 10 minutes                                      | 500                                | [src/air.ts](src/air.ts)               |
| Geocoding results      | Lower-cased query                                          | 24 hours                                        | 500                                | [src/air.ts](src/air.ts)               |
| AI plans               | Location, observation time, language and household profile | 30 minutes                                      | 200                                | [src/plan.ts](src/plan.ts)             |
| Vertex AI access token | Single slot                                                | Until 60 s before the token expires             | 1                                  | [src/llm/gemini.ts](src/llm/gemini.ts) |
| Static assets          | Route                                                      | Process lifetime (built at boot)                | Every servable file in `public/`   | [src/static.ts](src/static.ts)         |
| Rate-limit buckets     | Client IP                                                  | AI limiter: 6 tokens a minute; read limiter: 60 | 10,000 keys (oldest dropped first) | [src/ratelimit.ts](src/ratelimit.ts)   |

Only successful, schema-valid AI plans enter the plan cache. A rule-based fallback is served without being cached, so the next request tries the model again.

HTTP caching headers complement the server caches: geocoding is `public, max-age=86400`, air data is `private, max-age=300`, static assets are `public, max-age=300, must-revalidate` with a content-hash ETag, and everything else is `no-store`.

## Upstream calls

- **Parallel:** the air-quality and weather requests run together with `Promise.all`, so an air report costs one round trip of latency, not two ([src/air.ts](src/air.ts)).
- **Minimal payloads:** the forecast asks for 24 hours of PM2.5 and AQI (`forecast_hours=24`) and one hour of boundary-layer height (`forecast_hours=1`); geocoding asks for five results.
- **Coordinate snapping:** `snap()` rounds to two decimals before the cache lookup and before any upstream call, so everyone in the same ~1.1 km cell shares one entry. Geocoding results are snapped the same way.
- **Timeouts everywhere:** 8 s for Open-Meteo, 25 s for model calls, 3 s for the Vertex AI metadata token, and a 60 s `requestTimeout` on the Node server.
- **Bounded retries:** Gemini retries only `429`, `500`, `502`, `503` and `504`, at most twice, after 400 ms and then 800 ms. Any other status fails over at once, and the failed response body is cancelled to release the connection ([src/llm/gemini.ts](src/llm/gemini.ts)). The Bedrock client is limited to two attempts.
- **Lazy Bedrock SDK:** `@aws-sdk/client-bedrock-runtime` is loaded with a dynamic `import()` on the first Bedrock call and cached, and the `BedrockRuntimeClient` is constructed on first use (`client ??= ...`), so a process that never calls Bedrock neither loads the SDK nor builds a client ([src/llm/bedrock.ts](src/llm/bedrock.ts)).

## Computation

- **Window search is O(n):** `findWindow` makes one pass with a running sum, whatever the window size, and runs twice per air report over 24 points ([src/aqi.ts](src/aqi.ts)).
- **Closed-form impact maths:** indoor PM2.5 is one formula per scenario, and the commute model compares five candidate modes ([src/impact.ts](src/impact.ts)).
- **One pass over the forecast:** the hourly series is mapped and filtered in a single `flatMap` ([src/air.ts](src/air.ts)).
- **No work for invalid requests:** the body is validated before the rate limiter is charged and before any upstream or model call ([src/server.ts](src/server.ts)).

## AI cost and latency

- **Lite models by default:** Amazon Nova 2 Lite (`global.amazon.nova-2-lite-v1:0`, set by the deploy script) and Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`, the configuration default).
- **Trimmed prompts:** `facts()` drops the 24-point hourly series and the coordinates before serialising the data ([src/prompts.ts](src/prompts.ts)). For the test household the hourly series alone is 1,210 bytes of JSON, and the whole plan prompt is 2,500 characters; a test fails if that prompt reaches 4,000 characters.
- **One call per plan:** structured output is forced (a Bedrock tool call whose input schema is the plan's JSON Schema, or Gemini's `responseJsonSchema`), so a plan needs no repair round trips. An invalid answer fails over instead of re-prompting.
- **Capped output:** at most 4,096 output tokens per call, and answers to questions are asked to stay under 170 words.
- **Cached plans:** an identical request within 30 minutes costs no model call.
- **Rate limited:** the AI endpoints allow a burst of 10, then 6 requests a minute per client IP ([src/server.ts](src/server.ts)).
- **Streaming with disconnect handling:** `/api/ask` writes each chunk as it arrives (`x-accel-buffering: no`; the Lambda Function URL runs in `RESPONSE_STREAM` mode) and stops pulling tokens from the model as soon as `res.destroyed` is true.

## Payloads and transfer

- **JSON compression from 1 KB:** responses of 1,024 bytes or more are brotli-compressed (gzip when the client does not accept brotli); smaller ones go out as-is, because compression would not pay for itself. A fixture-sized air report is 1,808 bytes of JSON and 463 bytes with brotli; a fixture-sized plan response is 2,663 bytes and 804 bytes with brotli ([src/http.ts](src/http.ts)).
- **Pre-compressed static assets:** brotli and gzip variants of every file are built once at boot, and each `200` response carries an exact `Content-Length` ([src/static.ts](src/static.ts)).
- **Revalidation without bodies:** ETags are the first 16 base64url characters of the file's SHA-256 hash; a matching `If-None-Match` returns `304` with an empty body.
- **Early rejection:** request bodies are read in chunks, and reading stops with `413` as soon as 4,096 bytes are exceeded ([src/http.ts](src/http.ts)).

## Front-end weight

Measured from `public/` with the same zlib defaults the server uses at boot. `types.js` holds JSDoc typedefs that are only referenced from type comments, so the browser never requests it. To reproduce:

```bash
node -e 'const z=require("zlib"),fs=require("fs");for(const f of process.argv.slice(1)){const b=fs.readFileSync(f);console.log(f,b.length,z.gzipSync(b).length,z.brotliCompressSync(b).length)}' public/*.* public/js/*.js
```

| File                                             | Raw (bytes) |       gzip |     brotli | Downloaded by the page |
| ------------------------------------------------ | ----------: | ---------: | ---------: | ---------------------- |
| [public/favicon.svg](public/favicon.svg)         |         257 |        203 |        181 | yes                    |
| [public/index.html](public/index.html)           |      10,497 |      2,632 |      2,043 | yes                    |
| [public/js/api.js](public/js/api.js)             |       2,190 |        924 |        783 | yes                    |
| [public/js/chart.js](public/js/chart.js)         |       2,222 |      1,057 |        920 | yes                    |
| [public/js/dom.js](public/js/dom.js)             |       2,158 |        848 |        694 | yes                    |
| [public/js/format.js](public/js/format.js)       |       1,984 |      1,040 |        892 | yes                    |
| [public/js/main.js](public/js/main.js)           |       5,275 |      1,927 |      1,624 | yes                    |
| [public/js/plan-view.js](public/js/plan-view.js) |       3,344 |      1,361 |      1,197 | yes                    |
| [public/js/profile.js](public/js/profile.js)     |       1,461 |        603 |        528 | yes                    |
| [public/js/types.js](public/js/types.js)         |       1,439 |        613 |        546 | no (JSDoc types only)  |
| [public/js/views.js](public/js/views.js)         |       3,767 |      1,518 |      1,298 | yes                    |
| [public/styles.css](public/styles.css)           |       7,919 |      2,211 |      1,887 | yes                    |
| **Page total**                                   |  **41,074** | **14,324** | **12,047** |                        |

- **No framework and no client dependencies:** vanilla ES modules, no bundler, no web fonts (a system font stack), and no images apart from a 257-byte SVG favicon. The PM2.5 chart is inline SVG built from the data.
- **`modulepreload`:** every module is preloaded from `index.html`, so the browser fetches the module graph in parallel instead of discovering imports one level at a time. A test checks that every module imported by `main.js` is preloaded.
- **No wasted requests:** choosing a new place aborts the air request still in flight (`AbortController` in [public/js/main.js](public/js/main.js)), and geolocation accepts a fix up to five minutes old.
- **Repeat visits:** assets are fresh for 5 minutes, then revalidated with `304` responses that carry no body.

## Build and runtime footprint

- **Zero build step:** `npm start` is `node src/server.ts`; Node 24 strips the types at load time, and the [Dockerfile](Dockerfile) runs the same sources. Only the Lambda and Vercel bundles are built, with esbuild and minification ([scripts/aws/package.ts](scripts/aws/package.ts), [scripts/build-vercel.ts](scripts/build-vercel.ts)).
- **Small dependency surface:** one general runtime dependency, `zod`, plus `@aws-sdk/client-bedrock-runtime`, which only [src/llm/bedrock.ts](src/llm/bedrock.ts) uses. Gemini is called over REST without an SDK. The container installs production dependencies only (`npm ci --omit=dev`).
- **Pay per use:** production runs on AWS Lambda (512 MB, 60 s timeout) behind a Function URL, so it scales to zero when idle ([scripts/aws/lambda.ts](scripts/aws/lambda.ts)).

## Enforced by

These tests fail if an efficiency property regresses:

- [test/server.test.ts](test/server.test.ts): brotli bodies are smaller than the raw file and decompress to it; gzip and identity fallbacks; `304` with an empty body for a matching ETag.
- [test/static.test.ts](test/static.test.ts): lossless pre-compression, content-derived ETags, `304` on a matching `If-None-Match`.
- [test/http.test.ts](test/http.test.ts): small JSON stays uncompressed; large JSON is gzip- or brotli-compressed.
- [test/cache.test.ts](test/cache.test.ts): one shared in-flight promise for concurrent callers, failure eviction, TTL expiry and the size cap.
- [test/plan.test.ts](test/plan.test.ts): a repeated request is served from the plan cache with one model call; a failed plan is not cached; the prompt omits the hourly series and the location and stays under 4,000 characters; a `400` is not retried and a `503` is.
- [test/llm.test.ts](test/llm.test.ts): when Bedrock succeeds, Gemini is never called.
- [test/vertex.test.ts](test/vertex.test.ts): one metadata-token fetch serves two model calls.
- [test/aqi.test.ts](test/aqi.test.ts): the single-pass window search returns the right windows, including ties and edges.
- [test/ratelimit.test.ts](test/ratelimit.test.ts): rate-limit memory stays bounded at `maxKeys`.
- [test/frontend/a11y.test.ts](test/frontend/a11y.test.ts): every module imported by `main.js` is preloaded.
- [eslint.config.js](eslint.config.js): `complexity` 10 and `max-depth` 3 keep hot paths simple.
