import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const script = "import('./src/config.ts').then(m => console.log(JSON.stringify(m.config)))";

/** Loads config.ts in a fresh process with exactly the given environment. */
function loadConfig(env: Record<string, string>): Record<string, unknown> {
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd,
    env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", ...env },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out) as Record<string, unknown>;
}

describe("config", () => {
  it("applies defaults when nothing is set", () => {
    const config = loadConfig({});
    assert.equal(config.PORT, 8080);
    assert.equal(config.GEMINI_MODEL, "gemini-3.5-flash-lite");
    assert.equal(config.VERTEX_LOCATION, "global");
    assert.equal(config.GEMINI_API_KEY, undefined);
    assert.equal(config.VERTEX_PROJECT, undefined);
    assert.equal(config.BEDROCK_MODEL_ID, undefined);
  });

  it("coerces PORT from a string", () => {
    assert.equal(loadConfig({ PORT: "3000" }).PORT, 3000);
  });

  it("treats blank optional values as unset and trims the rest", () => {
    const config = loadConfig({ GEMINI_API_KEY: "   ", BEDROCK_MODEL_ID: "", VERTEX_PROJECT: "  proj  " });
    assert.equal(config.GEMINI_API_KEY, undefined);
    assert.equal(config.BEDROCK_MODEL_ID, undefined);
    assert.equal(config.VERTEX_PROJECT, "proj");
  });

  it("honours model and location overrides", () => {
    const config = loadConfig({ GEMINI_MODEL: "my-model", VERTEX_LOCATION: "us-central1" });
    assert.equal(config.GEMINI_MODEL, "my-model");
    assert.equal(config.VERTEX_LOCATION, "us-central1");
  });

  for (const port of ["abc", "0", "70000", "1.5"]) {
    it(`fails fast on invalid PORT=${port}`, () => {
      assert.throws(() => loadConfig({ PORT: port }));
    });
  }
});
