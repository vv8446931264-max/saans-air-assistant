/** Builds a JSDOM from public/index.html and exposes its browser globals for the front-end modules under test. */
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const html = readFileSync(new URL("../../public/index.html", import.meta.url), "utf8");
const GLOBALS = [
  "window",
  "document",
  "navigator",
  "Node",
  "Element",
  "HTMLElement",
  "SVGElement",
  "DocumentFragment",
  "HTMLFormElement",
  "HTMLTextAreaElement",
  "HTMLInputElement",
  "Event",
  "FormData",
] as const;

export interface Installed {
  dom: JSDOM;
  restore: () => void;
}

/** Create a fresh JSDOM page from index.html and copy its globals onto globalThis. */
export function installDom(): Installed {
  // "outside-only" lets tests eval code in the window while the page's own script tag never runs.
  const dom = new JSDOM(html, { url: "http://localhost/", pretendToBeVisual: true, runScripts: "outside-only" });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const source = dom.window as unknown as Record<string, unknown>;
  for (const key of GLOBALS) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value: source[key], configurable: true, writable: true });
  }
  const restore = (): void => {
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  };
  return { dom, restore };
}
