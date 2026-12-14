// The product's display names, in one place for the web app and First Steps Forward Desktop.

/** Full product name, for titles, About text and docs. */
export const PRODUCT_NAME = "First Steps Forward";

/** Short name, for tight spots: the top bar, browser tabs and the dock. */
export const PRODUCT_SHORT_NAME = "FSF";

/**
 * Browser tab title for a page: "Project home · First Steps Forward". The server and the
 * desktop probe recognise each other by this name (isProductTitle), so it stays in the title.
 */
export function pageTitle(page) {
  return `${page} · ${PRODUCT_NAME}`;
}

const TITLE_PATTERN = new RegExp(`${PRODUCT_NAME}|\\b${PRODUCT_SHORT_NAME}\\b`, "i");

/**
 * True when a page title says this product made the page. The one rule the server's own-row
 * scan (src/local/ade-self.mjs) and the desktop probe (desktop/main/probe.ts) share.
 */
export function isProductTitle(title) {
  return TITLE_PATTERN.test(title ?? "");
}
