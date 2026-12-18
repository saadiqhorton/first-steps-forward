import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCustomProperties, tokensJson } from "./export-tokens.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("parseCustomProperties reads simple --name: value lines", () => {
  const parsed = parseCustomProperties(
    `:root {\n  --space-2: 0.5rem;\n  --focus-ring: var(--accent);\n}\n`,
  );
  assert.equal(parsed["--space-2"], "0.5rem");
  assert.equal(parsed["--focus-ring"], "var(--accent)");
});

test("design/tokens.json matches CSS sources", () => {
  const expected = tokensJson(REPO);
  const actual = readFileSync(path.join(REPO, "design", "tokens.json"), "utf8");
  assert.equal(actual, expected);
  assert.match(actual, /"--focus-ring"/);
  assert.match(actual, /"--size-hit-collapse"/);
});
