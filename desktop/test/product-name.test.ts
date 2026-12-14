import assert from "node:assert/strict";
import { test } from "node:test";
import * as web from "../../src/shared/product-name.mjs";
import { isAdeTitle } from "../main/probe.ts";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "../shared/product-name.ts";

test("ADE Desktop shows the same product names as the web app", () => {
  assert.equal(PRODUCT_NAME, web.PRODUCT_NAME);
  assert.equal(PRODUCT_SHORT_NAME, web.PRODUCT_SHORT_NAME);
});

test("the probe still recognises a renamed server by its page title", () => {
  assert.ok(isAdeTitle(web.pageTitle("Project home")));
});
