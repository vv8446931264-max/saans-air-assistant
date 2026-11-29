/** Structured JSON logging: one line per event, parsed natively by CloudWatch and Cloud Logging. */
type Level = "info" | "warn" | "error";

function write(level: Level, message: string, fields: Record<string, unknown>): void {
  const line = JSON.stringify({ level, message, time: new Date().toISOString(), ...fields });
  (level === "error" ? process.stderr : process.stdout).write(`${line}\n`);
}

/** Converts an unknown thrown value into loggable fields without leaking it to clients. */
export const errorFields = (error: unknown): Record<string, unknown> =>
  error instanceof Error ? { error: error.message, name: error.name } : { error: String(error) };

export const log = {
  info: (message: string, fields: Record<string, unknown> = {}) => write("info", message, fields),
  warn: (message: string, fields: Record<string, unknown> = {}) => write("warn", message, fields),
  error: (message: string, fields: Record<string, unknown> = {}) => write("error", message, fields),
};
