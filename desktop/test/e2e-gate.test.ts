import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { e2eEnabled } from "../shared/e2e-gate.ts";

test("test switches work only when unpackaged and ADE_DESKTOP_E2E=1", () => {
  assert.equal(e2eEnabled({ ADE_DESKTOP_E2E: "1" }, false), true);
  assert.equal(e2eEnabled({ ADE_DESKTOP_E2E: "1" }, true), false);
  assert.equal(e2eEnabled({}, false), false);
  assert.equal(e2eEnabled({ ADE_DESKTOP_E2E: "0" }, false), false);
  assert.equal(e2eEnabled({ ADE_DESKTOP_E2E: "true" }, false), false);
});

test("main-process code reads ADE_DESKTOP_E2E only through e2eEnabled", () => {
  const root = path.join(import.meta.dirname, "..", "main");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith(".ts")) files.push(full);
    }
  };
  walk(root);
  for (const file of files) {
    const code = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
      .join("\n");
    assert.ok(!/process\.env\[\s*["']ADE_DESKTOP_E2E["']\s*\]/.test(code), `${file} reads ADE_DESKTOP_E2E directly`);
  }
});
