// The product's display names, in one place for the web app and ADE Desktop.
// Phase 1 of the rebrand reads these for visible text; the npm package, the `ade`
// command, ~/.ade and every ADE_* identifier keep their names until phase 2.

/** Full product name, for titles, About text and docs. */
export const PRODUCT_NAME = "First Steps Forward";

/** Short name, for tight spots: the top bar, browser tabs and the dock. */
export const PRODUCT_SHORT_NAME = "FSF";

/**
 * Browser tab title for a page. "ADE" stays in it: older ADE Desktop builds and the
 * self-detection in src/local/ade-self.mjs recognise a server by /ADE/i in its title.
 */
export function pageTitle(page) {
  return `${page} · ${PRODUCT_NAME} (ADE)`;
}
