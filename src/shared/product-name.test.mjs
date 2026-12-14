import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME, pageTitle } from "./product-name.mjs";

const ROUTES = path.join(import.meta.dirname, "..", "routes");

test("the product is named First Steps Forward, short name FSF", () => {
  assert.equal(PRODUCT_NAME, "First Steps Forward");
  assert.equal(PRODUCT_SHORT_NAME, "FSF");
});

test("page titles name the page and the product, and keep ADE for older desktops and self-detection", () => {
  assert.equal(pageTitle("Project home"), "Project home · First Steps Forward (ADE)");
  assert.match(pageTitle("Files"), /ADE/i);
});

test("every route title comes from pageTitle, so none drops the ADE marker", () => {
  for (const file of readdirSync(ROUTES).filter((f) => f.endsWith(".tsx"))) {
    const src = readFileSync(path.join(ROUTES, file), "utf8");
    assert.doesNotMatch(src, /\btitle: "/, `${file}: use pageTitle(...) for the title`);
  }
});
