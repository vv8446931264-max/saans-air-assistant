/** Saans HTTP server: stdlib `node:http`, in-memory pre-compressed static assets, JSON API. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { brotliCompressSync, gzipSync } from "node:zlib";
import type { z } from "zod";
import { geocode, getAir, UpstreamError } from "./air.ts";
import { askStream, generatePlan } from "./plan.ts";
import { createRateLimiter } from "./ratelimit.ts";
import { askRequest, coordsQuery, geocodeQuery, planRequest } from "./schemas.ts";

const MAX_BODY_BYTES = 4_096;
const COMPRESS_MIN_BYTES = 1_024;

const SECURITY_HEADERS = {
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
    "base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "geolocation=(self), camera=(), microphone=(), payment=()",
  "cross-origin-opener-policy": "same-origin",
} as const;

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/* ---------- static assets: allowlist read once at boot, compressed once, served from memory ---------- */

interface Asset {
  type: string;
  etag: string;
  raw: Buffer;
  br: Buffer;
  gzip: Buffer;
}

const PUBLIC_DIR = new URL("../public/", import.meta.url);
const STATIC_FILES: Record<string, [file: string, type: string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/favicon.svg": ["favicon.svg", "image/svg+xml"],
};

const assets = new Map<string, Asset>(
  Object.entries(STATIC_FILES).map(([route, [file, type]]) => {
    const raw = readFileSync(new URL(file, PUBLIC_DIR));
    const etag = `"${createHash("sha256").update(raw).digest("base64url").slice(0, 16)}"`;
    return [route, { type, etag, raw, br: brotliCompressSync(raw), gzip: gzipSync(raw) }];
  }),
);

/** Picks brotli, then gzip, from Accept-Encoding. */
function encodingFor(req: IncomingMessage): "br" | "gzip" | null {
  const accepted = String(req.headers["accept-encoding"] ?? "");
  return /\bbr\b/.test(accepted) ? "br" : /\bgzip\b/.test(accepted) ? "gzip" : null;
}

function serveAsset(req: IncomingMessage, res: ServerResponse, asset: Asset): void {
  res.setHeader("etag", asset.etag);
  res.setHeader("cache-control", "public, max-age=300, must-revalidate");
  res.setHeader("vary", "accept-encoding");
  if (req.headers["if-none-match"] === asset.etag) {
    res.writeHead(304).end();
    return;
  }
  const encoding = encodingFor(req);
  const payload = encoding ? asset[encoding] : asset.raw;
  if (encoding) res.setHeader("content-encoding", encoding);
  res.writeHead(200, { "content-type": asset.type, "content-length": payload.length }).end(payload);
}

/* ---------- JSON helpers ---------- */

function sendJson(req: IncomingMessage, res: ServerResponse, status: number, data: unknown, cache = "no-store"): void {
  let payload = Buffer.from(JSON.stringify(data));
  const headers: Record<string, string | number> = { "content-type": "application/json; charset=utf-8", "cache-control": cache, vary: "accept-encoding" };
  const encoding = payload.length >= COMPRESS_MIN_BYTES ? encodingFor(req) : null;
  if (encoding) {
    // ponytail: sync compression is ~0.1 ms for these <10 KB payloads; go async if responses grow.
    payload = encoding === "br" ? brotliCompressSync(payload) : gzipSync(payload);
    headers["content-encoding"] = encoding;
  }
  res.writeHead(status, { ...headers, "content-length": payload.length }).end(payload);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
    throw new HttpError(415, "Content-Type must be application/json");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "Request body too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Malformed JSON");
  }
}

function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new HttpError(400, `Invalid ${issue?.path.join(".") || "request"}: ${issue?.message ?? "bad input"}`);
  }
  return result.data;
}

/** Cloud Run appends the real client IP as the last X-Forwarded-For entry; earlier entries are client-controlled. */
function clientIp(req: IncomingMessage): string {
  const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim();
  return forwarded || req.socket.remoteAddress || "unknown";
}

/* ---------- routes ---------- */

const aiLimiter = createRateLimiter(10, 6); // burst 10, then 6 AI calls per minute per IP

function requireQuota(req: IncomingMessage): void {
  if (!aiLimiter(clientIp(req))) throw new HttpError(429, "Too many requests — please wait a minute and try again.");
}

type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;

const routes: Record<string, Handler> = {
  "GET /api/health": async (req, res) => sendJson(req, res, 200, { ok: true }),

  "GET /api/geocode": async (req, res, url) => {
    const { q } = validate(geocodeQuery, Object.fromEntries(url.searchParams));
    sendJson(req, res, 200, { results: await geocode(q) }, "public, max-age=86400");
  },

  "GET /api/air": async (req, res, url) => {
    const { lat, lon } = validate(coordsQuery, Object.fromEntries(url.searchParams));
    sendJson(req, res, 200, await getAir(lat, lon), "private, max-age=300");
  },

  "POST /api/plan": async (req, res) => {
    const { lat, lon, language, profile } = validate(planRequest, await readJson(req));
    requireQuota(req);
    sendJson(req, res, 200, await generatePlan(await getAir(lat, lon), profile, language));
  },

  "POST /api/ask": async (req, res) => {
    const { lat, lon, language, question, profile } = validate(askRequest, await readJson(req));
    requireQuota(req);
    const stream = askStream(await getAir(lat, lon), question, language, profile);
    const first = await stream.next(); // surface Gemini failures as a JSON error before streaming starts
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
    if (!first.done) res.write(first.value);
    for await (const text of stream) {
      if (res.destroyed) break; // client went away: stop pulling tokens
      res.write(text);
    }
    res.end();
  },
};

export async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    const asset = req.method === "GET" || req.method === "HEAD" ? assets.get(url.pathname) : undefined;
    if (asset) return serveAsset(req, res, asset);
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) throw new HttpError(404, "Not found");
    await route(req, res, url);
  } catch (error) {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (error instanceof HttpError) return sendJson(req, res, error.status, { error: error.message });
    console.error(`${req.method} ${url.pathname} failed:`, error);
    const upstream = error instanceof UpstreamError || (error as Error).name === "TimeoutError";
    sendJson(req, res, 502, {
      error: upstream ? "Air-quality service is unavailable right now. Please retry shortly." : "The assistant is unavailable right now. Please retry shortly.",
    });
  }
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 8080);
  const server = createServer((req, res) => void handle(req, res));
  server.requestTimeout = 60_000;
  server.listen(port, () => console.info(`Saans listening on http://localhost:${port}`));
  process.on("SIGTERM", () => server.close(() => process.exit(0)));
}
