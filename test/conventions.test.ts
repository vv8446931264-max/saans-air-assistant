/** Repository conventions, enforced as tests: the codebase is read as text and rules are checked with regexes. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";

const ROOT = join(import.meta.dirname, "..");

/** Recursively lists files under `dir` (relative to the repo root) whose names end with `ext`. */
function listFiles(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(path, ext));
    else if (entry.name.endsWith(ext)) out.push(path.replaceAll("\\", "/"));
  }
  return out.sort();
}

/** Reads a repo-relative file as UTF-8 text. */
const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");

const SRC = listFiles("src", ".ts");
const FRONT = listFiles("public/js", ".js");
const SCRIPTS = listFiles("scripts", ".ts");

/** Asserts that no file in `files` matches `pattern`, naming the offenders on failure. */
function assertNone(files: string[], pattern: RegExp, what: string): void {
  const bad = files.filter((f) => pattern.test(read(f)));
  assert.deepEqual(bad, [], `${what}: ${bad.join(", ")}`);
}

/** Local relative import specifiers of a source file, normalised to a repo-relative path. */
function localImports(file: string): string[] {
  const dir = file.slice(0, file.lastIndexOf("/"));
  const specs = [...read(file).matchAll(/from\s+"(\.{1,2}\/[^"]+)"/g)].map((m) => m[1] ?? "");
  return specs.map((s) => relative(ROOT, join(ROOT, dir, s)).replaceAll("\\", "/"));
}

describe("file headers", () => {
  it("every source, script and front-end file opens with a purpose comment", () => {
    const missing = [...SRC, ...FRONT, ...SCRIPTS].filter(
      (f) => !/^(\/\*\*|\/\/ @ts-check\s*\n\s*(\/\*\*|\/\/))/.test(read(f)),
    );
    assert.deepEqual(missing, [], `missing header comment: ${missing.join(", ")}`);
  });

  it("every front-end module starts with // @ts-check", () => {
    const missing = FRONT.filter((f) => !read(f).startsWith("// @ts-check"));
    assert.deepEqual(missing, [], `missing // @ts-check: ${missing.join(", ")}`);
  });
});

describe("hygiene", () => {
  it("has no console usage in src or public/js", () => {
    assertNone([...SRC, ...FRONT], /\bconsole\./, "console. found");
  });

  it("reads process.env only in src/config.ts", () => {
    assertNone(
      SRC.filter((f) => f !== "src/config.ts"),
      /process\.env/,
      "process.env outside config",
    );
  });

  it("has no TODO/FIXME/XXX/HACK markers", () => {
    assertNone([...SRC, ...FRONT, ...SCRIPTS], /\b(TODO|FIXME|XXX|HACK)\b/, "marker found");
  });

  it("front end avoids innerHTML, eval, new Function and inline styles", () => {
    const files = [...FRONT, ...listFiles("public", ".html"), ...listFiles("public", ".css")];
    assertNone(files, /innerHTML|\beval\(|new Function|style=/, "unsafe pattern in public");
  });
});

describe("layering", () => {
  it("llm providers never import server, http, static or plan", () => {
    const banned = ["src/server.ts", "src/http.ts", "src/static.ts", "src/plan.ts"];
    const bad = SRC.filter((f) => f.startsWith("src/llm/")).filter((f) =>
      localImports(f).some((i) => banned.includes(i)),
    );
    assert.deepEqual(bad, [], `llm layer imports upward: ${bad.join(", ")}`);
  });

  it("pure modules import only aqi.ts from src", () => {
    for (const file of ["src/aqi.ts", "src/impact.ts", "src/cache.ts", "src/ratelimit.ts"]) {
      const extra = localImports(file).filter((i) => i !== "src/aqi.ts");
      assert.deepEqual(extra, [], `${file} is not pure: ${extra.join(", ")}`);
    }
    assert.deepEqual(localImports("src/aqi.ts"), [], "aqi.ts must import nothing");
  });

  it("only server.ts imports static.ts", () => {
    const bad = SRC.filter((f) => f !== "src/server.ts" && localImports(f).includes("src/static.ts"));
    assert.deepEqual(bad, [], `static.ts imported by: ${bad.join(", ")}`);
  });
});

describe("documentation", () => {
  it("every exported function in src has a JSDoc block", () => {
    const offenders: string[] = [];
    for (const file of SRC) {
      const lines = read(file).split("\n");
      lines.forEach((line, i) => {
        const name = /^export (?:async )?function\*? (\w+)/.exec(line)?.[1];
        if (name !== undefined && !(lines[i - 1] ?? "").trim().endsWith("*/")) {
          offenders.push(`${file}:${name}`);
        }
      });
    }
    assert.deepEqual(offenders, [], `undocumented exports: ${offenders.join(", ")}`);
  });
});
