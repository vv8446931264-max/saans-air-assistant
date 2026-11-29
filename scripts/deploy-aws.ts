/**
 * Deploys Saans to AWS Lambda behind a public Function URL (response streaming). The AWS Lambda Web
 * Adapter layer runs the unchanged node:http server; Bedrock is reached with the function's IAM role
 * (no keys). Idempotent: creates on first run, updates afterwards.
 *
 * Usage: npm run deploy:aws   (AWS CLI v2 configured; optional GEMINI_API_KEY in env/.env for failover)
 */
import { existsSync, statSync } from "node:fs";
import { ensureRole } from "./aws/iam.ts";
import { deployFunction, ensureFunctionUrl } from "./aws/lambda.ts";
import { bundle, packageArchive } from "./aws/package.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const archive = packageArchive(await bundle());
console.info(`Bundle ready (${Math.round(statSync(archive).size / 1024)} KB zipped)`);
await deployFunction(await ensureRole(), archive);
console.info(`Deployed: ${ensureFunctionUrl()}`);
