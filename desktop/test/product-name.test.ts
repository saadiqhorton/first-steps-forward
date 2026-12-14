import assert from "node:assert/strict";
import { test } from "node:test";
import * as web from "../../src/shared/product-name.mjs";
import { isFsfTitle } from "../main/probe.ts";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DESKTOP_NAME, PRODUCT_NAME, PRODUCT_SHORT_NAME } from "../shared/product-name.ts";

test("FSF Desktop shows the same product names as the web app", () => {
  assert.equal(PRODUCT_NAME, web.PRODUCT_NAME);
  assert.equal(PRODUCT_SHORT_NAME, web.PRODUCT_SHORT_NAME);
});

test("the probe still recognises a renamed server by its page title", () => {
  assert.ok(isFsfTitle(web.pageTitle("Project home")));
});

test("the installed app is called First Steps Forward Desktop, with no bare product name in its display strings", () => {
  const desktop = path.resolve(import.meta.dirname, "..");
  const yml = readFileSync(path.join(desktop, "electron-builder.yml"), "utf8");
  const pkg = JSON.parse(readFileSync(path.join(desktop, "package.json"), "utf8")) as { productName: string };
  assert.equal(DESKTOP_NAME, "First Steps Forward Desktop");
  assert.equal(pkg.productName, DESKTOP_NAME);
  assert.match(yml, new RegExp(`^productName: ${DESKTOP_NAME}$`, "m"));
  assert.match(yml, new RegExp(`^ {6}Name: ${DESKTOP_NAME}$`, "m"), "the Linux desktop entry");
  assert.match(yml, /NSMicrophoneUsageDescription: First Steps Forward Desktop uses/);
});
