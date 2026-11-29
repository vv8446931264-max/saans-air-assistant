/** HTTP primitives shared by every route: security headers, errors, JSON I/O, validation, client IP. */
import type { IncomingMessage, ServerResponse } from "node:http";
import { brotliCompressSync, gzipSync } from "node:zlib";
import type { z } from "zod";

/** Largest accepted request body. Plan and ask payloads are well under 1 KB. */
export const MAX_BODY_BYTES = 4_096;

/** JSON responses smaller than this are sent uncompressed: compression would not pay for itself. */
const COMPRESS_MIN_BYTES = 1_024;

/** Applied to every response. Strict CSP is possible because the UI has no inline scripts or styles. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
    "base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; upgrade-insecure-requests",
  "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "geolocation=(self), camera=(), microphone=(), payment=()",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
};

/** An error whose message is safe to show to the client, with the HTTP status to send. */
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * A request header as one string. Absent reads as `""`; a repeated header (typed `string[]`) is
 * comma-joined, which is how HTTP combines repeated field values.
 */
function header(req: IncomingMessage, name: string): string {
  const value = req.headers[name];
  return Array.isArray(value) ? value.join(",") : (value ?? "");
}

/**
 * Picks the best compression the client accepts.
 * @returns `"br"`, `"gzip"`, or `null` for identity.
 */
export function encodingFor(req: IncomingMessage): "br" | "gzip" | null {
  const accepted = header(req, "accept-encoding");
  if (/\bbr\b/.test(accepted)) return "br";
  return /\bgzip\b/.test(accepted) ? "gzip" : null;
}

/** A JSON response for {@link sendJson}. */
export interface JsonReply {
  /** HTTP status code. */
  status: number;
  /** Serialised with `JSON.stringify`. */
  body: unknown;
  /** Cache-Control value; defaults to `no-store`. */
  cache?: string;
}

/**
 * Sends a JSON reply, compressed when large enough and the client accepts it.
 * @param reply Status code, body and optional Cache-Control value.
 */
export function sendJson(req: IncomingMessage, res: ServerResponse, reply: JsonReply): void {
  const { status, body, cache = "no-store" } = reply;
  let payload = Buffer.from(JSON.stringify(body));
  const headers: Record<string, string | number> = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": cache,
    vary: "accept-encoding",
  };
  const encoding = payload.length >= COMPRESS_MIN_BYTES ? encodingFor(req) : null;
  if (encoding) {
    // Trade-off: sync compression is ~0.1 ms for these <10 KB payloads; go async if responses grow.
    payload = encoding === "br" ? brotliCompressSync(payload) : gzipSync(payload);
    headers["content-encoding"] = encoding;
  }
  res.writeHead(status, { ...headers, "content-length": payload.length }).end(payload);
}

/**
 * Reads and parses a JSON request body.
 * @throws {HttpError} 415 for a non-JSON content type, 413 above {@link MAX_BODY_BYTES}, 400 for malformed JSON.
 */
export async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!header(req, "content-type").startsWith("application/json")) {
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

/**
 * Validates untrusted input against a Zod schema.
 * @throws {HttpError} 400 naming the first invalid field.
 */
export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new HttpError(400, `Invalid ${issue?.path.join(".") || "request"}: ${issue?.message ?? "bad input"}`);
}

/**
 * Client IP for rate limiting. Cloud Run and Lambda Function URLs put the real client IP last in
 * X-Forwarded-For; earlier entries are client-controlled and ignored.
 */
export function clientIp(req: IncomingMessage): string {
  const forwarded = header(req, "x-forwarded-for").split(",").pop()?.trim();
  return forwarded || req.socket.remoteAddress || "unknown";
}
