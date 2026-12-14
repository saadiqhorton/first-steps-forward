import assert from "node:assert/strict";
import { test } from "node:test";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "./product-name.mjs";

test("the product is named First Steps Forward, short name FSF", () => {
  assert.equal(PRODUCT_NAME, "First Steps Forward");
  assert.equal(PRODUCT_SHORT_NAME, "FSF");
});
