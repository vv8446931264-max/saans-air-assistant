/** Structured JSON logging: one line per event, parsed natively by CloudWatch and Cloud Logging. */
type Level = "info" | "warn" | "error";

function write(level: Level, message: string, fields: Record<string, unknown>): void {
  const line = JSON.stringify({ level, message, time: new Date().toISOString(), ...fields });
  (level === "error" ? process.stderr : process.stdout).write(`${line}\n`);
}

/** Converts an unknown thrown value into loggable fields without leaking it to clients. */
export const errorFields = (error: unknown): Record<string, unknown> =>
  error instanceof Error ? { error: error.message, name: error.name } : { error: String(error) };

/** The logging function for one level: `fields` are merged into the JSON line. */
function logger(level: Level): (message: string, fields?: Record<string, unknown>) => void {
  return (message, fields = {}) => {
    write(level, message, fields);
  };
}

/** `log.info` and `log.warn` write to stdout, `log.error` to stderr; every call is one JSON line. */
export const log = { info: logger("info"), warn: logger("warn"), error: logger("error") };
