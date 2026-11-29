/**
 * Packages Saans for Vercel's Build Output API v3: one bundled Node function serves every route, so
 * headers, compression, caching and validation are identical to the Lambda and container builds.
 *
 * Usage: npm run build:vercel && vercel deploy --prebuilt --prod
 */
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const OUT = ".vercel/output";
const FUNCTION_DIR = `${OUT}/functions/index.func`;

rmSync(OUT, { recursive: true, force: true });
mkdirSync(FUNCTION_DIR, { recursive: true });

await build({
  stdin: { contents: 'export { handle as default } from "./src/server.ts";', resolveDir: ".", loader: "ts" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  minify: true,
  outfile: `${FUNCTION_DIR}/src/index.mjs`,
});
cpSync("public", `${FUNCTION_DIR}/public`, { recursive: true }); // server.ts reads ../public/ relative to itself

const functionConfig = {
  runtime: "nodejs22.x",
  handler: "src/index.mjs",
  launcherType: "Nodejs",
  shouldAddHelpers: false,
  supportsResponseStreaming: true,
};
writeFileSync(`${FUNCTION_DIR}/.vc-config.json`, JSON.stringify(functionConfig));
writeFileSync(`${OUT}/config.json`, JSON.stringify({ version: 3, routes: [{ src: "/(.*)", dest: "/index" }] }));
console.info(`Vercel build output written to ${OUT}`);
