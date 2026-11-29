import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";
import { air, planResponse } from "./data.ts";
import { installDom, type Installed } from "./setup.ts";

interface Violation {
  id: string;
  help: string;
  nodes: { target: unknown[] }[];
}
interface AxeApi {
  run: (ctx: unknown, opts: unknown) => Promise<{ violations: Violation[] }>;
}

const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
let env: Installed;

before(() => {
  env = installDom();
});
after(() => {
  env.restore();
});

async function audit(): Promise<string[]> {
  const { window } = env.dom;
  window.eval(axeSource);
  const axe = (window as unknown as { axe: AxeApi }).axe;
  // jsdom cannot compute layout or paint, so colour contrast is the only rule that cannot run here.
  const result = await axe.run(window.document, { rules: { "color-contrast": { enabled: false } } });
  return [...result.violations].map(
    (v) => `${v.id}: ${v.help} (${[...v.nodes].map((n) => String(n.target)).join(" | ")})`,
  );
}

describe("axe-core on the rendered page", () => {
  it("has no violations with the initial markup", async () => {
    assert.deepEqual(await audit(), []);
  });

  it("has no violations once air, places, the plan and an answer are rendered", async () => {
    const views = await import("../../public/js/views.js");
    const planView = await import("../../public/js/plan-view.js");
    views.renderPlaces([{ name: "Delhi", lat: 28.6, lon: 77.2 }], () => undefined);
    views.renderAir(air(), "Delhi");
    planView.renderPlan(planResponse("bedrock", ["Mask up outdoors"]), "hi");
    const { document } = env.dom.window;
    document.getElementById("plan")?.removeAttribute("hidden");
    const out = document.getElementById("ask-out");
    if (out) out.textContent = "Keep the windows closed.";
    assert.deepEqual(await audit(), []);
  });
});
