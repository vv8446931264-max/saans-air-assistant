# Security Policy

## Supported versions

Only the `main` branch is supported. Security fixes land there and are deployed from there.

## Reporting a vulnerability

Please do not open a public issue. Open a private GitHub security advisory on this repository (Security tab, then "Report a vulnerability").

## Controls in place

- Strict Content-Security-Policy with `script-src 'self'`; no inline scripts or styles
- HSTS, `X-Content-Type-Options`, `X-Frame-Options: DENY` with `frame-ancestors 'none'`, `Referrer-Policy`, and `Permissions-Policy` (geolocation limited to `self`)
- Zod strict schemas on every request body and query: unknown keys rejected, enums for all profile fields, numeric ranges enforced
- 4 KB request body cap
- Per-IP token-bucket rate limiting on AI endpoints
- Static files served from an in-memory allowlist, so filesystem path traversal is not possible
- All AI calls are server-side. The Gemini key is sent in a request header, never in a URL. On Cloud Run, Vertex AI uses the service account, so no key is kept in the environment
- Prompt-injection defence: user free text is length-limited, delimited, and declared as data in the system instruction
- AI output is never rendered as HTML (DOM `textContent` only) and is schema-validated before use
- Upstream fetches have timeouts
- Generic error messages; no stack traces are returned to clients
- Container runs as the non-root `node` user
- CI runs `npm audit` (production dependencies, high severity and above) and gitleaks on every push and pull request
