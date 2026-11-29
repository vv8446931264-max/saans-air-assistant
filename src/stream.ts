/** Writes a model's token stream to the response as plain text, capped in length and failure-tolerant. */
import type { ServerResponse } from "node:http";
import { errorFields, log } from "./log.ts";

/** Longest streamed answer in characters; a runaway model is cut off here instead of billed on. */
export const MAX_STREAM_CHARS = 4_000;

/**
 * Streams text to `res` and always ends it. Stops pulling tokens once `cap` characters are sent or
 * the client disconnects; a provider failure mid-stream is logged and the partial text is kept.
 * @param first The already-read first step of the stream (read early so failures can be a JSON error).
 * @param rest The remaining stream.
 * @param cap Maximum characters to send.
 */
export async function writeCapped(
  res: ServerResponse,
  first: IteratorResult<string>,
  rest: AsyncIterable<string>,
  cap = MAX_STREAM_CHARS,
): Promise<void> {
  let sent = 0;
  const emit = (text: string): boolean => {
    const part = text.slice(0, cap - sent);
    res.write(part);
    sent += part.length;
    return sent < cap;
  };
  try {
    if (!first.done && !emit(first.value)) {
      res.end();
      return;
    }
    for await (const text of rest) {
      if (res.destroyed || !emit(text)) break; // client went away or cap reached: stop pulling tokens
    }
  } catch (error) {
    log.warn("stream failed mid-response", errorFields(error));
  }
  res.end();
}
