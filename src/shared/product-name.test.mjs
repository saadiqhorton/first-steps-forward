import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME, isProductTitle, pageTitle } from "./product-name.mjs";

const ROUTES = path.join(import.meta.dirname, "..", "routes");

test("the product is named First Steps Forward, short name FSF", () => {
  assert.equal(PRODUCT_NAME, "First Steps Forward");
  assert.equal(PRODUCT_SHORT_NAME, "FSF");
});

test("page titles name the page and the product, and the product name is the recognition rule", () => {
  assert.equal(pageTitle("Project home"), "Project home · First Steps Forward");
  assert.equal(isProductTitle(pageTitle("Files")), true);
  assert.equal(isProductTitle("Agents · First Steps Forward"), true);
  assert.equal(isProductTitle("FSF Desktop"), true);
  assert.equal(isProductTitle("Agents — ADE"), false, "the old name is not this product any more");
  assert.equal(isProductTitle("Vite App"), false);
  assert.equal(isProductTitle(""), false);
});

test("every route title comes from pageTitle, so none drops the product name", () => {
  for (const file of readdirSync(ROUTES).filter((f) => f.endsWith(".tsx"))) {
    const src = readFileSync(path.join(ROUTES, file), "utf8");
    assert.doesNotMatch(src, /\btitle: "/, `${file}: use pageTitle(...) for the title`);
  }
});
