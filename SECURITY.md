# Security Policy

## Supported versions

Only the `main` branch is supported. Security fixes land there and are deployed from there.

## Reporting a vulnerability

Please do not open a public issue. Open a private GitHub security advisory on this repository (Security tab, then "Report a vulnerability").

## Controls in place

- Strict Content-Security-Policy with `script-src 'self'`; no inline scripts or styles
- HSTS, `X-Content-Type-Options`, `X-Frame-Options: DENY` with `frame-ancestors 'none'`, `Referrer-Policy`, and `Permissions-Policy` (geolocation limited to `self`)
- Zod strict schemas on every request body and query: unknown keys rejected, enums for all profile fields, numeric ranges enforced
- Configuration (`src/config.ts`) is validated with Zod at startup. A missing or invalid value stops the process before it serves any request, rather than failing mid-request
- 4 KB request body cap
- Per-IP token-bucket rate limiting on AI endpoints
- Static files served from an in-memory allowlist built at boot, so only files present at boot are routable and filesystem path traversal is not possible
- All AI calls are server-side. The Gemini key is sent in a request header, never in a URL. The optional Vertex AI backend (only when `VERTEX_PROJECT` is set, on Google Cloud Run) uses the service account, so no key is kept in the environment
- Bedrock is called through the Lambda's IAM execution role; no long-lived AWS access keys are deployed or stored in code or environment variables
- Least-privilege IAM policy scoped to one model: CloudWatch Logs, plus `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` on the Nova 2 Lite foundation model and its global inference profile only
- Lambda environment variables, including the Gemini key, are encrypted at rest with KMS
- The Lambda Function URL is HTTPS-only
- Prompt-injection defence: user free text is length-limited, delimited, and declared as data in the system instruction
- AI output is never rendered as HTML (DOM `textContent` only) and is schema-validated before use
- Upstream fetches have timeouts
- Generic error messages; no stack traces are returned to clients
- Structured logs (`src/log.ts`) never include request bodies or secrets. Each log line records the event, the HTTP method, the path without its query string, and the error name and message. Request headers, cookies and API keys are not logged
- Container runs as the non-root `node` user
- CI runs `npm audit` (production dependencies, high severity and above) and gitleaks on every push and pull request
