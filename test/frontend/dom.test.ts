import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { installDom, type Installed } from "./setup.ts";

let env: Installed;
let dom: typeof import("../../public/js/dom.js");
before(async () => {
  env = installDom();
  dom = await import("../../public/js/dom.js");
});
after(() => {
  env.restore();
});

describe("dom helpers", () => {
  it("$ finds elements by id", () => {
    assert.equal(dom.$("main").tagName, "MAIN");
  });

  it("el sets attributes and skips null, undefined and false", () => {
    const attrs = { href: "/x", hidden: true, title: null, rel: undefined, tabindex: false, "data-n": 3 };
    const node = dom.el("a", attrs, "go", 7);
    assert.equal(node.getAttribute("href"), "/x");
    assert.equal(node.getAttribute("hidden"), "");
    assert.equal(node.getAttribute("data-n"), "3");
    assert.equal(node.hasAttribute("title"), false);
    assert.equal(node.hasAttribute("tabindex"), false);
    assert.equal(node.textContent, "go7");
  });

  it("el ignores null, undefined and false children", () => {
    assert.equal(dom.el("p", {}, null, undefined, false, "ok").textContent, "ok");
  });

  it("renders markup-looking strings as text, never as HTML", () => {
    const evil = '<img src=x onerror="alert(1)">';
    const node = dom.el("p", {}, evil);
    assert.equal(node.querySelector("img"), null);
    assert.equal(node.textContent, evil);
    dom.showError(evil);
    assert.equal(dom.$("error").querySelector("img"), null);
    assert.equal(dom.$("error").textContent, evil);
  });

  it("svg creates namespaced elements with attributes and children", () => {
    const node = dom.svg("svg", { viewBox: "0 0 1 1" }, dom.svg("title", {}, "t"));
    assert.equal(node.namespaceURI, "http://www.w3.org/2000/svg");
    assert.equal(node.getAttribute("viewBox"), "0 0 1 1");
    assert.equal(node.querySelector("title")?.textContent, "t");
  });

  it("showError and clearError toggle the alert text", () => {
    dom.showError("boom");
    assert.equal(dom.$("error").textContent, "boom");
    dom.clearError();
    assert.equal(dom.$("error").textContent, "");
  });

  it("setInvalid sets and clears the aria attributes", () => {
    const input = dom.$("q");
    dom.setInvalid(input, "search-status");
    assert.equal(input.getAttribute("aria-invalid"), "true");
    assert.equal(input.getAttribute("aria-describedby"), "search-status");
    dom.setInvalid(input, null);
    assert.equal(input.hasAttribute("aria-invalid"), false);
    assert.equal(input.hasAttribute("aria-describedby"), false);
  });
});
