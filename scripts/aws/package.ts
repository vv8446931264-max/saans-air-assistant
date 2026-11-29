/** Builds the Lambda deployment archive: esbuild bundle + run.sh + the static public/ tree. */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { build } from "esbuild";
import { zipSync, type Zippable } from "fflate";

const UNIX = 3;
const EXECUTABLE = (0o100755 << 16) >>> 0; // zip external attributes: regular file, rwxr-xr-x

/** Bundles server.ts (its `import.meta.main` block starts the server) into one ESM file. */
export async function bundle(): Promise<Uint8Array> {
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

/**
 * Zips run.sh (executable), the bundle and every file in public/ (server.ts reads ../public/).
 * @param code the bundled server.
 * @returns the path of the written zip archive.
 */
export function packageArchive(code: Uint8Array): string {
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
