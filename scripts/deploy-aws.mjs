// Deploys Saans to AWS Lambda behind a public Function URL (response streaming). The AWS Lambda
// Web Adapter layer runs the unchanged node:http server; Bedrock is reached with the function's
// IAM role (no keys). Idempotent: creates on first run, updates afterwards.
// Usage: npm run deploy:aws   (AWS CLI v2 configured; optional GEMINI_API_KEY in env/.env for failover)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { build } from "esbuild";

const REGION = process.env.AWS_REGION ?? "ap-south-1";
const FUNCTION = "saans";
const ROLE = "saans-lambda-role";
const MODEL = process.env.BEDROCK_MODEL_ID ?? "global.amazon.nova-2-lite-v1:0";
const ADAPTER_LAYER = `arn:aws:lambda:${REGION}:753240598075:layer:LambdaAdapterLayerX86:25`;
if (existsSync(".env")) process.loadEnvFile(".env");

const aws = (args, { optional = false } = {}) => {
  try {
    const out = execFileSync("aws", [...args, "--region", REGION, "--output", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return out.trim() ? JSON.parse(out) : {};
  } catch (error) {
    if (optional) return null;
    throw new Error(`aws ${args.slice(0, 2).join(" ")} failed: ${error.stderr ?? error.message}`);
  }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Minimal deflate zip writer that records Unix modes (Lambda needs run.sh executable; Windows zips lose that). */
function zip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data, mode = 0o644 } of entries) {
    const file = Buffer.from(name);
    const body = deflateRawSync(data);
    const header = (size) => Buffer.alloc(size);
    const local = header(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(file.length, 26);
    const dir = header(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(0x0314, 4); // made by Unix, zip 2.0
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(crc32(data), 16);
    dir.writeUInt32LE(body.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(file.length, 28);
    dir.writeUInt32LE(((0o100000 | mode) << 16) >>> 0, 38);
    dir.writeUInt32LE(offset, 42);
    parts.push(local, file, body);
    central.push(dir, file);
    offset += 30 + file.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

// 1. Bundle: server.ts is the entry, so `import.meta.main` starts it; public/ sits beside src/ as it expects.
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
const files = ["index.html", "styles.css", "app.js", "favicon.svg"].map((name) => ({ name: `public/${name}`, data: readFileSync(`public/${name}`) }));
const archive = join(tmpdir(), "saans-lambda.zip");
writeFileSync(
  archive,
  zip([
    { name: "run.sh", data: Buffer.from("#!/bin/sh\nexec node src/index.mjs\n"), mode: 0o755 },
    { name: "src/index.mjs", data: Buffer.from(outputFiles[0].contents) },
    ...files,
  ]),
);
console.info(`Bundle ready (${Math.round(readFileSync(archive).length / 1024)} KB zipped)`);

// 2. Least-privilege execution role: CloudWatch Logs + one Bedrock model.
const { Account } = aws(["sts", "get-caller-identity"]);
let role = aws(["iam", "get-role", "--role-name", ROLE], { optional: true })?.Role;
if (!role) {
  role = aws([
    "iam", "create-role", "--role-name", ROLE,
    "--assume-role-policy-document",
    JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }] }),
  ]).Role;
  console.info("Created IAM role; waiting for it to propagate");
  await sleep(10_000);
}
aws(["iam", "attach-role-policy", "--role-name", ROLE, "--policy-arn", "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"]);
const foundationModel = MODEL.replace(/^(global|us|eu|apac|in)\./, "");
aws([
  "iam", "put-role-policy", "--role-name", ROLE, "--policy-name", "bedrock-invoke",
  "--policy-document",
  JSON.stringify({
    Version: "2012-10-17",
    Statement: [{
      Effect: "Allow",
      Action: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
      Resource: [
        `arn:aws:bedrock:${REGION}:${Account}:inference-profile/${MODEL}`,
        `arn:aws:bedrock:*::foundation-model/${foundationModel}`,
        `arn:aws:bedrock:::foundation-model/${foundationModel}`,
      ],
    }],
  }),
]);

// 3. Function: env vars go through a temp file so secrets never appear in the process list.
const envFile = join(tmpdir(), "saans-env.json");
writeFileSync(envFile, JSON.stringify({
  Variables: {
    AWS_LAMBDA_EXEC_WRAPPER: "/opt/bootstrap",
    AWS_LWA_INVOKE_MODE: "response_stream",
    AWS_LWA_READINESS_CHECK_PATH: "/api/health",
    PORT: "8080",
    NODE_ENV: "production",
    BEDROCK_MODEL_ID: MODEL,
    ...(process.env.GEMINI_API_KEY && { GEMINI_API_KEY: process.env.GEMINI_API_KEY }),
  },
}), { mode: 0o600 });
const config = [
  "--runtime", "nodejs22.x", "--handler", "run.sh", "--memory-size", "512", "--timeout", "60",
  "--layers", ADAPTER_LAYER, "--environment", `file://${envFile}`,
];
try {
  if (aws(["lambda", "get-function", "--function-name", FUNCTION], { optional: true })) {
    aws(["lambda", "update-function-code", "--function-name", FUNCTION, "--zip-file", `fileb://${archive}`]);
    aws(["lambda", "wait", "function-updated-v2", "--function-name", FUNCTION]);
    aws(["lambda", "update-function-configuration", "--function-name", FUNCTION, "--role", role.Arn, ...config]);
  } else {
    for (let attempt = 1; ; attempt++) {
      try {
        aws(["lambda", "create-function", "--function-name", FUNCTION, "--role", role.Arn, "--architectures", "x86_64", "--zip-file", `fileb://${archive}`, ...config]);
        break;
      } catch (error) {
        if (attempt >= 6 || !/cannot be assumed|role/i.test(error.message)) throw error;
        await sleep(5_000); // a brand-new IAM role takes a few seconds to become assumable
      }
    }
  }
  aws(["lambda", "wait", "function-updated-v2", "--function-name", FUNCTION]);
} finally {
  rmSync(envFile, { force: true });
}

// 4. Public HTTPS Function URL with streaming.
let url = aws(["lambda", "get-function-url-config", "--function-name", FUNCTION], { optional: true })?.FunctionUrl;
if (!url) {
  url = aws(["lambda", "create-function-url-config", "--function-name", FUNCTION, "--auth-type", "NONE", "--invoke-mode", "RESPONSE_STREAM"]).FunctionUrl;
  aws(["lambda", "add-permission", "--function-name", FUNCTION, "--statement-id", "public-url", "--action", "lambda:InvokeFunctionUrl", "--principal", "*", "--function-url-auth-type", "NONE"]);
  aws(["lambda", "add-permission", "--function-name", FUNCTION, "--statement-id", "public-invoke", "--action", "lambda:InvokeFunction", "--principal", "*", "--invoked-via-function-url"], { optional: true });
}
console.info(`Deployed: ${url}`);
