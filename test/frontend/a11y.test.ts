import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const publicDir = new URL("../../public/", import.meta.url);
const html = readFileSync(new URL("index.html", publicDir), "utf8");

/** All start tags of `tag`, as raw attribute strings. */
const tags = (tag: string): string[] =>
  [...html.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, "gi"))].map((m) => m[1] ?? "");
const attr = (attrs: string, name: string): string | undefined =>
  new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];

describe("index.html document structure", () => {
  it("declares the page language", () => assert.match(html, /<html[^>]+lang="en"/));
  it("has exactly one h1", () => assert.equal(tags("h1").length, 1));
  it("has a main landmark that the skip link targets", () => {
    const main = tags("main").find((a) => attr(a, "id") === "main");
    assert.ok(main, "main#main missing");
    assert.match(html, /<a[^>]+class="skip-link"[^>]+href="#main"/);
  });
  it("has no skipped heading levels", () => {
    const levels = [...html.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
    levels.reduce((prev, cur) => {
      assert.ok(cur <= prev + 1, `h${cur} follows h${prev}`);
      return cur;
    });
  });
  it("has a noscript fallback", () => assert.match(html, /<noscript\b[^>]*>[\s\S]*JavaScript[\s\S]*<\/noscript\s*>/));
});

describe("index.html forms", () => {
  const labelled = new Set([...html.matchAll(/<label[^>]+for="([^"]+)"/g)].map((m) => m[1]));
  const wrapped = [...html.matchAll(/<label\s*>[\s\S]*?<\/label\s*>/g)].map((m) => m[0]);

  it("labels every non-checkbox control", () => {
    for (const tag of ["input", "select", "textarea"]) {
      for (const attrs of tags(tag)) {
        if (attr(attrs, "type") === "checkbox") continue;
        const id = attr(attrs, "id");
        assert.ok(attr(attrs, "aria-label") || (id && labelled.has(id)), `unlabelled <${tag} ${attrs.trim()}>`);
      }
    }
  });
  it("wraps every checkbox in a label with text", () => {
    const boxes = tags("input").filter((a) => attr(a, "type") === "checkbox");
    assert.ok(boxes.length > 0);
    assert.equal(wrapped.filter((w) => w.includes('type="checkbox"')).length, boxes.length);
  });
  it("gives every fieldset a legend", () => {
    const sets = [...html.matchAll(/<fieldset\b[\s\S]*?<\/fieldset>/g)].map((m) => m[0]);
    assert.ok(sets.length > 0);
    for (const s of sets) assert.match(s, /<legend>[^<]+<\/legend>/);
  });
  it("points number inputs at an existing hint", () => {
    const numbers = tags("input").filter((a) => attr(a, "type") === "number");
    assert.equal(numbers.length, 4);
    for (const n of numbers) {
      assert.ok(attr(n, "inputmode"), "inputmode missing");
      const hint = attr(n, "aria-describedby");
      assert.ok(hint && html.includes(`id="${hint}"`), `missing hint ${hint}`);
    }
  });
  it("tags native-script language options with lang", () => {
    for (const code of ["hi", "bn", "mr", "ta", "te", "es"]) {
      assert.match(html, new RegExp(`<option value="${code}" lang="${code}">`));
    }
  });
});

describe("index.html live regions and CSP safety", () => {
  it("has an alert and status live regions", () => {
    assert.match(html, /role="alert"/);
    assert.match(html, /role="status"/);
    assert.match(html, /aria-live="polite"/);
  });
  it("has no inline scripts", () => {
    for (const attrs of tags("script")) assert.ok(attr(attrs, "src"), `inline <script ${attrs}>`);
  });
  it("has no style attributes or inline event handlers", () => {
    assert.doesNotMatch(html, /\sstyle\s*=/i);
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  });
});

describe("index.html assets", () => {
  const files = (pattern: RegExp): string[] => [...html.matchAll(pattern)].map((m) => m[1] ?? "");
  const onDisk = (path: string): boolean => existsSync(new URL(path.replace(/^\//, ""), publicDir));

  it("loads the module entry point from disk", () => {
    const [entry] = files(/<script[^>]+type="module"[^>]+src="([^"]+)"/g);
    assert.equal(entry, "/js/main.js");
    assert.ok(onDisk(entry ?? ""));
  });
  it("preloads only existing modules, including the entry point", () => {
    const hrefs = files(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g);
    assert.ok(hrefs.includes("/js/main.js"));
    for (const href of hrefs) assert.ok(onDisk(href), `${href} missing`);
  });
  it("preloads every module under public/js", () => {
    const imports = [...readFileSync(new URL("js/main.js", publicDir), "utf8").matchAll(/from ["']\.\/(\w+)\.js["']/g)];
    assert.ok(imports.length > 0);
    for (const m of imports) assert.match(html, new RegExp(`href="/js/${m[1]}\\.js"`));
  });
});
