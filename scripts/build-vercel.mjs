// Packages Saans for Vercel's Build Output API v3: one bundled Node function serves every route,
// so headers, compression, caching and validation are identical to the Cloud Run container.
// Usage: npm run build:vercel && vercel deploy --prebuilt --prod
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";

const out = ".vercel/output";
const fn = `${out}/functions/index.func`;

rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });

await build({
  stdin: { contents: 'export { handle as default } from "./src/server.ts";', resolveDir: ".", loader: "ts" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  minify: true,
  outfile: `${fn}/src/index.mjs`,
});
cpSync("public", `${fn}/public`, { recursive: true }); // server.ts reads ../public/ relative to itself

writeFileSync(
  `${fn}/.vc-config.json`,
  JSON.stringify({
    runtime: "nodejs22.x",
    handler: "src/index.mjs",
    launcherType: "Nodejs",
    shouldAddHelpers: false,
    supportsResponseStreaming: true,
  }),
);
writeFileSync(`${out}/config.json`, JSON.stringify({ version: 3, routes: [{ src: "/(.*)", dest: "/index" }] }));
console.info(`Vercel build output written to ${out}`);
