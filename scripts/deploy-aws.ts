/**
 * Deploys Saans to AWS Lambda behind a public Function URL (response streaming). The AWS Lambda Web
 * Adapter layer runs the unchanged node:http server; Bedrock is reached with the function's IAM role
 * (no keys). Idempotent: creates on first run, updates afterwards.
 *
 * Usage: npm run deploy:aws   (AWS CLI v2 configured; optional GEMINI_API_KEY in env/.env for failover)
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { build } from "esbuild";
import { zipSync, type Zippable } from "fflate";

const REGION = process.env.AWS_REGION ?? "ap-south-1";
const FUNCTION = "saans";
const ROLE = "saans-lambda-role";
const MODEL = process.env.BEDROCK_MODEL_ID ?? "global.amazon.nova-2-lite-v1:0";
const ADAPTER_LAYER = `arn:aws:lambda:${REGION}:753240598075:layer:LambdaAdapterLayerX86:25`;
const UNIX = 3;
const EXECUTABLE = (0o100755 << 16) >>> 0; // zip external attributes: regular file, rwxr-xr-x
const ROLE_PROPAGATION_MS = 10_000;

if (existsSync(".env")) process.loadEnvFile(".env");

type Json = Record<string, unknown>;

/** Runs an AWS CLI command and parses its JSON output; `optional` turns failures into `null`. */
function aws(args: string[], { optional = false } = {}): Json | null {
  try {
    const out = execFileSync("aws", [...args, "--region", REGION, "--output", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return out.trim() ? (JSON.parse(out) as Json) : {};
  } catch (error) {
    if (optional) return null;
    const detail = (error as { stderr?: string }).stderr ?? (error as Error).message;
    throw new Error(`aws ${args.slice(0, 2).join(" ")} failed: ${detail}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Bundles server.ts (its `import.meta.main` block starts the server) into one ESM file. */
async function bundle(): Promise<Uint8Array> {
  const { outputFiles } = await build({
    entryPoints: ["src/server.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    minify: true,
    write: false,
    outfile: "src/index.mjs",
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  });
  const [output] = outputFiles;
  if (!output) throw new Error("esbuild produced no output");
  return output.contents;
}

/** Zips run.sh (executable), the bundle and every file in public/ (server.ts reads ../public/). */
function packageArchive(code: Uint8Array): string {
  const files: Zippable = {
    "run.sh": [Buffer.from("#!/bin/sh\nexec node src/index.mjs\n"), { os: UNIX, attrs: EXECUTABLE }],
    "src/index.mjs": code,
  };
  for (const entry of readdirSync("public", { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[relative(".", path).replaceAll("\\", "/")] = readFileSync(path);
  }
  const archive = join(tmpdir(), "saans-lambda.zip");
  writeFileSync(archive, zipSync(files, { level: 9 }));
  return archive;
}

/** Least-privilege execution role: CloudWatch Logs plus invoke on one Bedrock model. */
async function ensureRole(): Promise<string> {
  const { Account } = aws(["sts", "get-caller-identity"]) as { Account: string };
  let role = aws(["iam", "get-role", "--role-name", ROLE], { optional: true })?.Role as { Arn: string } | undefined;
  if (!role) {
    const trust = {
      Version: "2012-10-17",
      Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
    };
    role = aws(["iam", "create-role", "--role-name", ROLE, "--assume-role-policy-document", JSON.stringify(trust)])
      ?.Role as { Arn: string };
    console.info("Created IAM role; waiting for it to propagate");
    await sleep(ROLE_PROPAGATION_MS);
  }
  aws([
    "iam",
    "attach-role-policy",
    "--role-name",
    ROLE,
    "--policy-arn",
    "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
  ]);
  const foundationModel = MODEL.replace(/^(global|us|eu|apac|in)\./, "");
  const policy = {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Action: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
        Resource: [
          `arn:aws:bedrock:${REGION}:${Account}:inference-profile/${MODEL}`,
          `arn:aws:bedrock:*::foundation-model/${foundationModel}`,
          `arn:aws:bedrock:::foundation-model/${foundationModel}`,
        ],
      },
    ],
  };
  aws([
    "iam",
    "put-role-policy",
    "--role-name",
    ROLE,
    "--policy-name",
    "bedrock-invoke",
    "--policy-document",
    JSON.stringify(policy),
  ]);
  return role.Arn;
}

/** Creates or updates the function. Env vars go through a temp file so secrets never hit the process list. */
async function deployFunction(roleArn: string, archive: string): Promise<void> {
  const envFile = join(tmpdir(), "saans-env.json");
  const variables = {
    AWS_LAMBDA_EXEC_WRAPPER: "/opt/bootstrap",
    AWS_LWA_INVOKE_MODE: "response_stream",
    AWS_LWA_READINESS_CHECK_PATH: "/api/health",
    PORT: "8080",
    NODE_ENV: "production",
    BEDROCK_MODEL_ID: MODEL,
    ...(process.env.GEMINI_API_KEY && { GEMINI_API_KEY: process.env.GEMINI_API_KEY }),
  };
  writeFileSync(envFile, JSON.stringify({ Variables: variables }), { mode: 0o600 });
  const settings = [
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
  try {
    if (aws(["lambda", "get-function", "--function-name", FUNCTION], { optional: true })) {
      aws(["lambda", "update-function-code", "--function-name", FUNCTION, "--zip-file", `fileb://${archive}`]);
      aws(["lambda", "wait", "function-updated-v2", "--function-name", FUNCTION]);
      aws(["lambda", "update-function-configuration", "--function-name", FUNCTION, "--role", roleArn, ...settings]);
    } else {
      await createFunction(roleArn, archive, settings);
    }
    aws(["lambda", "wait", "function-updated-v2", "--function-name", FUNCTION]);
  } finally {
    rmSync(envFile, { force: true });
  }
}

/** A brand-new IAM role takes a few seconds to become assumable, so creation is retried briefly. */
async function createFunction(roleArn: string, archive: string, settings: string[]): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      aws([
        "lambda",
        "create-function",
        "--function-name",
        FUNCTION,
        "--role",
        roleArn,
        "--architectures",
        "x86_64",
        "--zip-file",
        `fileb://${archive}`,
        ...settings,
      ]);
      return;
    } catch (error) {
      if (attempt >= 6 || !/cannot be assumed|role/i.test((error as Error).message)) throw error;
      await sleep(5_000);
    }
  }
}

/** Public HTTPS Function URL with streaming; returns its address. */
function ensureFunctionUrl(): string {
  const existing = aws(["lambda", "get-function-url-config", "--function-name", FUNCTION], { optional: true });
  if (existing) return existing.FunctionUrl as string;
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
  aws([
    "lambda",
    "add-permission",
    "--function-name",
    FUNCTION,
    "--statement-id",
    "public-url",
    "--action",
    "lambda:InvokeFunctionUrl",
    "--principal",
    "*",
    "--function-url-auth-type",
    "NONE",
  ]);
  aws(
    [
      "lambda",
      "add-permission",
      "--function-name",
      FUNCTION,
      "--statement-id",
      "public-invoke",
      "--action",
      "lambda:InvokeFunction",
      "--principal",
      "*",
      "--invoked-via-function-url",
    ],
    { optional: true },
  );
  return created?.FunctionUrl as string;
}

const archive = packageArchive(await bundle());
console.info(`Bundle ready (${Math.round(readFileSync(archive).length / 1024)} KB zipped)`);
await deployFunction(await ensureRole(), archive);
console.info(`Deployed: ${ensureFunctionUrl()}`);
