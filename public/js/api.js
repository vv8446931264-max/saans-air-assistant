// @ts-check
/** Network helpers for the Saans JSON API. */

/**
 * Message for an unknown thrown value.
 * @param {unknown} err
 * @param {string} fallback
 * @returns {string}
 */
export const messageOf = (err, fallback) => (err instanceof Error ? err.message : fallback);

/**
 * Extract the server's `{error}` message from a failed response.
 * @param {Response} res
 * @returns {Promise<string>}
 */
export async function errorMessage(res) {
  try {
    const body = await res.json();
    if (body && typeof body.error === "string") return body.error;
  } catch {
    /* fall through to generic message */
  }
  return `Request failed (${res.status}).`;
}

/**
 * Fetch JSON; throws an Error carrying the server's message on failure.
 * @param {string} url
 * @param {RequestInit} [init]
 * @returns {Promise<any>}
 */
export async function fetchJson(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json();
}

/**
 * Build fetch options for a JSON POST.
 * @param {unknown} body
 * @returns {RequestInit}
 */
export const postJson = (body) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/**
 * POST JSON and hand each decoded text chunk of the streamed reply to `onChunk`.
 * @param {string} url
 * @param {unknown} body
 * @param {(text: string) => void} onChunk
 * @returns {Promise<void>}
 */
export async function streamText(url, body, onChunk) {
  const res = await fetch(url, postJson(body));
  if (!res.ok || !res.body) throw new Error(await errorMessage(res));
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onChunk(decoder.decode(value, { stream: true }));
  }
}
