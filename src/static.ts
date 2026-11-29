/**
 * Static assets: every file under public/ is read once at boot, hashed and pre-compressed, then
 * served from memory. Only files present at boot are routable, so path traversal is impossible.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { encodingFor } from "./http.ts";

export interface Asset {
  type: string;
  etag: string;
  raw: Buffer;
  br: Buffer;
  gzip: Buffer;
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
};

/** Short revalidation window: ETags make repeat visits a 304 with no body. */
const CACHE_CONTROL = "public, max-age=300, must-revalidate";

/**
 * Loads all servable files below `dir` into a route → asset map. `index.html` is also served at `/`.
 * @param dir Directory URL ending in `/`.
 */
export function loadAssets(dir: URL): Map<string, Asset> {
  const root = fileURLToPath(dir);
  const assets = new Map<string, Asset>();
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  for (const entry of files) {
    const type = CONTENT_TYPES[extname(entry.name)];
    if (!type) continue;
    const path = join(entry.parentPath, entry.name);
    const route = `/${relative(root, path).replaceAll("\\", "/")}`;
    const raw = readFileSync(path);
    const etag = `"${createHash("sha256").update(raw).digest("base64url").slice(0, 16)}"`;
    const asset = { type, etag, raw, br: brotliCompressSync(raw), gzip: gzipSync(raw) };
    assets.set(route, asset);
    if (route === "/index.html") assets.set("/", asset);
  }
  return assets;
}

/** Sends an asset with ETag revalidation and the best compression the client accepts. */
export function serveAsset(req: IncomingMessage, res: ServerResponse, asset: Asset): void {
  res.setHeader("etag", asset.etag);
  res.setHeader("cache-control", CACHE_CONTROL);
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
