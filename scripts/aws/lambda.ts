/** Lambda function create/update and the public streaming Function URL. */
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aws, field, sleep } from "./cli.ts";
import { ADAPTER_LAYER, FUNCTION, MODEL } from "./config.ts";

const CREATE_ATTEMPTS = 6;
const CREATE_RETRY_MS = 5_000;

/** Environment variables for the function (the Gemini key is only forwarded when set). */
function environment(): Record<string, string> {
  return {
    AWS_LAMBDA_EXEC_WRAPPER: "/opt/bootstrap",
    AWS_LWA_INVOKE_MODE: "response_stream",
    AWS_LWA_READINESS_CHECK_PATH: "/api/health",
    PORT: "8080",
    NODE_ENV: "production",
    BEDROCK_MODEL_ID: MODEL,
    ...(process.env.GEMINI_API_KEY && { GEMINI_API_KEY: process.env.GEMINI_API_KEY }),
  };
}

/** Runtime settings shared by create and update calls. */
function settings(envFile: string): string[] {
  return [
    "--runtime",
    "nodejs22.x",
    "--handler",
    "run.sh",
    "--memory-size",
    "512",
    "--timeout",
    "60",
    "--layers",
    ADAPTER_LAYER,
    "--environment",
    `file://${envFile}`,
  ];
}

/** A brand-new IAM role takes a few seconds to become assumable, so creation is retried briefly. */
async function createFunction(roleArn: string, archive: string, shared: string[]): Promise<void> {
  const args = ["lambda", "create-function", "--function-name", FUNCTION, "--role", roleArn];
  args.push("--architectures", "x86_64", "--zip-file", `fileb://${archive}`, ...shared);
  for (let attempt = 1; ; attempt++) {
    try {
      aws(args);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= CREATE_ATTEMPTS || !/cannot be assumed|role/i.test(message)) throw error;
      await sleep(CREATE_RETRY_MS);
    }
  }
}

/** Updates an existing function's code and then its configuration. */
function updateFunction(roleArn: string, archive: string, shared: string[]): void {
  aws(["lambda", "update-function-code", "--function-name", FUNCTION, "--zip-file", `fileb://${archive}`]);
  aws(["lambda", "wait", "function-updated-v2", "--function-name", FUNCTION]);
  aws(["lambda", "update-function-configuration", "--function-name", FUNCTION, "--role", roleArn, ...shared]);
}

/**
 * Creates or updates the function. Env vars go through a 0600 temp file so secrets never hit the process list.
 * @param roleArn execution role ARN.
 * @param archive path of the deployment zip.
 */
export async function deployFunction(roleArn: string, archive: string): Promise<void> {
  const envFile = join(tmpdir(), "saans-env.json");
  writeFileSync(envFile, JSON.stringify({ Variables: environment() }), { mode: 0o600 });
  try {
    const shared = settings(envFile);
    if (aws(["lambda", "get-function", "--function-name", FUNCTION], { optional: true })) {
      updateFunction(roleArn, archive, shared);
    } else {
      await createFunction(roleArn, archive, shared);
    }
    aws(["lambda", "wait", "function-updated-v2", "--function-name", FUNCTION]);
  } finally {
    rmSync(envFile, { force: true });
  }
}

/** Allows unauthenticated invocation through the Function URL. */
function allowPublicInvoke(): void {
  const permission = ["lambda", "add-permission", "--function-name", FUNCTION, "--principal", "*"];
  const url = [...permission, "--statement-id", "public-url", "--action", "lambda:InvokeFunctionUrl"];
  aws([...url, "--function-url-auth-type", "NONE"]);
  const invoke = [...permission, "--statement-id", "public-invoke", "--action", "lambda:InvokeFunction"];
  aws([...invoke, "--invoked-via-function-url"], { optional: true });
}

/**
 * Ensures a public HTTPS Function URL with response streaming exists.
 * @returns the Function URL.
 */
export function ensureFunctionUrl(): string {
  const existing = aws(["lambda", "get-function-url-config", "--function-name", FUNCTION], { optional: true });
  if (existing) return field(existing, "FunctionUrl");
  const created = aws([
    "lambda",
    "create-function-url-config",
    "--function-name",
    FUNCTION,
    "--auth-type",
    "NONE",
    "--invoke-mode",
    "RESPONSE_STREAM",
  ]);
  allowPublicInvoke();
  return field(created, "FunctionUrl");
}
