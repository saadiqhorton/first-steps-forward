// ADE Desktop reads the same display names as the web app.
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "../../src/shared/product-name.mjs";

export { PRODUCT_NAME, PRODUCT_SHORT_NAME };

/** The desktop app's name: window title, About, menus. */
export const DESKTOP_NAME = `${PRODUCT_NAME} Desktop`;

/** Where space is tight, and in running text. */
export const DESKTOP_SHORT_NAME = `${PRODUCT_SHORT_NAME} Desktop`;
