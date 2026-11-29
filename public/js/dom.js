// @ts-check
/** Tiny DOM helpers. Text is always appended as text nodes, never parsed as HTML. */

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Look up an element that is known to exist in index.html.
 * @param {string} id
 * @returns {HTMLElement}
 */
export const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * Build an HTML element.
 * @param {string} tag
 * @param {Record<string, string | number | boolean | null | undefined>} [attrs]
 * @param {...(string | number | Node | null | undefined | false)} children
 * @returns {HTMLElement}
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) {
    if (c != null && c !== false) node.append(typeof c === "number" ? String(c) : c);
  }
  return node;
}

/**
 * Build an SVG element.
 * @param {string} tag
 * @param {Record<string, string | number>} attrs
 * @param {...(string | Node)} kids
 * @returns {SVGElement}
 */
export function svg(tag, attrs, ...kids) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  node.append(...kids);
  return node;
}

/**
 * Show a message in the page-level alert region.
 * @param {string} msg
 * @returns {void}
 */
export function showError(msg) {
  $("error").textContent = msg;
}

/**
 * Clear the page-level alert region.
 * @returns {void}
 */
export function clearError() {
  $("error").textContent = "";
}

/**
 * Flag an input as invalid and tie it to the message explaining why, or clear the flag.
 * @param {HTMLElement} input
 * @param {string | null} messageId id of the describing element, or null to clear
 * @returns {void}
 */
export function setInvalid(input, messageId) {
  if (messageId) {
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", messageId);
  } else {
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
  }
}
