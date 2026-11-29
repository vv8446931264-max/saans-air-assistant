/** Thin wrapper around the AWS CLI (JSON in, JSON out) plus a promise-based sleep. */
import { execFileSync } from "node:child_process";
import { REGION } from "./config.ts";

/** Parsed JSON object returned by the AWS CLI. */
export type Json = Record<string, unknown>;

/** Type guard for plain objects. */
function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null;
}

/**
 * Reads a nested string property from a CLI response, failing loudly when it is absent.
 * @param value parsed CLI response.
 * @param path property names to descend through.
 */
export function field(value: unknown, ...path: string[]): string {
  let current: unknown = value;
  for (const key of path) current = isRecord(current) ? current[key] : undefined;
  if (typeof current !== "string") throw new Error(`AWS response is missing ${path.join(".")}`);
  return current;
}

/** Extracts the most useful failure text from an unknown thrown value. */
function describe(error: unknown): string {
  if (isRecord(error) && typeof error.stderr === "string") return error.stderr;
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs an AWS CLI command and parses its JSON output.
 * @param args CLI arguments (region and output format are appended).
 * @param options `optional` turns failures into `null`.
 * @returns the parsed response, `{}` for empty output, or `null` for tolerated failures.
 */
export function aws(args: string[], { optional = false } = {}): Json | null {
  try {
    const out = execFileSync("aws", [...args, "--region", REGION, "--output", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const parsed: unknown = out.trim() ? JSON.parse(out) : {};
    return isRecord(parsed) ? parsed : {};
  } catch (error) {
    if (optional) return null;
    throw new Error(`aws ${args.slice(0, 2).join(" ")} failed: ${describe(error)}`, { cause: error });
  }
}

/** Resolves after `ms` milliseconds. */
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
