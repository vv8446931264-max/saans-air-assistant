/** Least-privilege IAM execution role for the Lambda function. */
import { aws, field, sleep } from "./cli.ts";
import { MODEL, REGION, ROLE } from "./config.ts";

const ROLE_PROPAGATION_MS = 10_000;
const POLICY_VERSION = "2012-10-17";

/** Trust policy letting Lambda assume the role. */
function trustPolicy(): string {
  return JSON.stringify({
    Version: POLICY_VERSION,
    Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
  });
}

/** Inline policy allowing invocation of exactly one Bedrock model. */
function bedrockPolicy(account: string): string {
  const foundationModel = MODEL.replace(/^(global|us|eu|apac|in)\./, "");
  return JSON.stringify({
    Version: POLICY_VERSION,
    Statement: [
      {
        Effect: "Allow",
        Action: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
        Resource: [
          `arn:aws:bedrock:${REGION}:${account}:inference-profile/${MODEL}`,
          `arn:aws:bedrock:*::foundation-model/${foundationModel}`,
          `arn:aws:bedrock:::foundation-model/${foundationModel}`,
        ],
      },
    ],
  });
}

/** Returns the role ARN, creating the role (and waiting for propagation) when it does not exist. */
async function getOrCreateRole(): Promise<string> {
  const existing = aws(["iam", "get-role", "--role-name", ROLE], { optional: true });
  if (existing) return field(existing, "Role", "Arn");
  const created = aws(["iam", "create-role", "--role-name", ROLE, "--assume-role-policy-document", trustPolicy()]);
  console.info("Created IAM role; waiting for it to propagate");
  await sleep(ROLE_PROPAGATION_MS);
  return field(created, "Role", "Arn");
}

/**
 * Ensures the execution role exists with CloudWatch Logs plus invoke on one Bedrock model.
 * @returns the role ARN.
 */
export async function ensureRole(): Promise<string> {
  const account = field(aws(["sts", "get-caller-identity"]), "Account");
  const arn = await getOrCreateRole();
  aws([
    "iam",
    "attach-role-policy",
    "--role-name",
    ROLE,
    "--policy-arn",
    "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
  ]);
  const put = ["iam", "put-role-policy", "--role-name", ROLE, "--policy-name", "bedrock-invoke"];
  aws([...put, "--policy-document", bedrockPolicy(account)]);
  return arn;
}
