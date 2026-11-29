/** Saans HTTP server: routes and process wiring. Primitives live in http.ts, static assets in static.ts. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { geocode, getAir, UpstreamError } from "./air.ts";
import { config } from "./config.ts";
import { clientIp, HttpError, readJson, SECURITY_HEADERS, sendJson, validate } from "./http.ts";
import { errorFields, log } from "./log.ts";
import { askStream, generatePlan } from "./plan.ts";
import { createRateLimiter } from "./ratelimit.ts";
import { askRequest, coordsQuery, geocodeQuery, planRequest } from "./schemas.ts";
import { loadAssets, serveAsset } from "./static.ts";
import { writeCapped } from "./stream.ts";

const assets = loadAssets(new URL("../public/", import.meta.url));

/** AI endpoints are the expensive ones: burst of 10, then 6 calls per minute per client IP. */
const aiLimiter = createRateLimiter(10, 6);

/** Read endpoints are cheap (cached, keyless upstreams) so their limiter is looser: burst of 60, then 60 a minute. */
const readLimiter = createRateLimiter(60, 60);

/**
 * Spends one request from the caller's quota.
 * @param limiter The AI limiter for plan/ask, the looser read limiter for geocode/air.
 * @throws {HttpError} 429 once the client's bucket is empty.
 */
function requireQuota(req: IncomingMessage, limiter = aiLimiter): void {
  if (!limiter(clientIp(req))) throw new HttpError(429, "Too many requests — please wait a minute and try again.");
}

/** A route handler: synchronous, or a promise that settles once the response has been sent. */
type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => void | Promise<void>;

const routes: Readonly<Record<string, Handler>> = {
  "GET /api/health": (req, res) => {
    sendJson(req, res, { status: 200, body: { ok: true } });
  },

  "GET /api/geocode": async (req, res, url) => {
    const { q } = validate(geocodeQuery, Object.fromEntries(url.searchParams));
    requireQuota(req, readLimiter);
    sendJson(req, res, { status: 200, body: { results: await geocode(q) }, cache: "public, max-age=86400" });
  },

  "GET /api/air": async (req, res, url) => {
    const { lat, lon } = validate(coordsQuery, Object.fromEntries(url.searchParams));
    requireQuota(req, readLimiter);
    sendJson(req, res, { status: 200, body: await getAir(lat, lon), cache: "private, max-age=300" });
  },

  "POST /api/plan": async (req, res) => {
    const { lat, lon, language, profile } = validate(planRequest, await readJson(req));
    requireQuota(req);
    sendJson(req, res, { status: 200, body: await generatePlan(await getAir(lat, lon), profile, language) });
  },

  "POST /api/ask": async (req, res) => {
    const { lat, lon, language, question, profile } = validate(askRequest, await readJson(req));
    requireQuota(req);
    const stream = askStream(await getAir(lat, lon), question, language, profile);
    const first = await stream.next(); // surface model failures as a JSON error before streaming starts
    res.writeHead(200, {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    });
    await writeCapped(res, first, stream);
  },
};

/** Methods each API path accepts, derived from the route table, for 405 `Allow` headers. */
const allowedMethods = new Map<string, string[]>();
for (const key of Object.keys(routes)) {
  const [method = "", path = ""] = key.split(" ");
  allowedMethods.set(path, [...(allowedMethods.get(path) ?? []), method]);
}

/**
 * Finds the handler for a request.
 * @throws {HttpError} 405 (with an `Allow` header) for a known path with the wrong method, else 404.
 */
function resolveRoute(req: IncomingMessage, res: ServerResponse, url: URL): Handler {
  const route = routes[`${req.method} ${url.pathname}`];
  if (route) return route;
  const allow = allowedMethods.get(url.pathname);
  if (!allow) throw new HttpError(404, "Not found");
  res.setHeader("allow", allow.join(", "));
  throw new HttpError(405, "Method not allowed");
}

/** Maps an unexpected failure to a generic 502 message; details go to the logs only. */
function upstreamMessage(error: unknown): string {
  const upstream = error instanceof UpstreamError || (error instanceof Error && error.name === "TimeoutError");
  return upstream
    ? "Air-quality service is unavailable right now. Please retry shortly."
    : "The assistant is unavailable right now. Please retry shortly.";
}

/** Single entry point for every request (also used by the Vercel and Lambda bundles and the tests). */
export async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    const asset = req.method === "GET" || req.method === "HEAD" ? assets.get(url.pathname) : undefined;
    if (asset) {
      serveAsset(req, res, asset);
      return;
    }
    await resolveRoute(req, res, url)(req, res, url);
  } catch (error) {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (error instanceof HttpError) {
      sendJson(req, res, { status: error.status, body: { error: error.message } });
      return;
    }
    log.error("request failed", { method: req.method, path: url.pathname, ...errorFields(error) });
    sendJson(req, res, { status: 502, body: { error: upstreamMessage(error) } });
  }
}

/**
 * Process wiring: listens on `port` and, on SIGTERM, stops accepting connections and exits with 0
 * once in-flight requests have finished.
 * @param port TCP port; 0 picks a free one (used by the tests).
 * @returns The server; it is accepting connections once it emits `listening`.
 */
export function start(port: number): Server {
  const server = createServer({ maxHeaderSize: 16_384 }, (req, res) => void handle(req, res));
  server.requestTimeout = 60_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  server.listen(port, () => {
    log.info("server listening", { port });
  });
  process.on("SIGTERM", () => server.close(() => process.exit(0)));
  return server;
}

if (import.meta.main) start(config.PORT);
