/** Shared deployment constants for the AWS Lambda deploy script. */

/** AWS region the stack is deployed to. */
export const REGION = process.env.AWS_REGION ?? "ap-south-1";
/** Lambda function name. */
export const FUNCTION = "saans";
/** Execution role name. */
export const ROLE = "saans-lambda-role";
/** Bedrock model (or inference profile) id the function may invoke. */
export const MODEL = process.env.BEDROCK_MODEL_ID ?? "global.amazon.nova-2-lite-v1:0";
/** AWS Lambda Web Adapter layer that runs the unchanged node:http server. */
export const ADAPTER_LAYER = `arn:aws:lambda:${REGION}:753240598075:layer:LambdaAdapterLayerX86:25`;
