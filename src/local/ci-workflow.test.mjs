import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CI = path.join(REPO, ".github", "workflows", "ci.yml");

test("ci.yml runs the formal self-update check on ubuntu-latest with setup-java", () => {
  const yaml = readFileSync(CI, "utf8");
  assert.match(yaml, /ubuntu-latest/);
  assert.match(yaml, /actions\/setup-java@/);
  assert.match(yaml, /java-version:\s*["']?21/);
  assert.match(yaml, /npm run verify:formal/);
  assert.doesNotMatch(yaml, /\b3100\b/);
  assert.doesNotMatch(yaml, /~\/\.ade/);
  assert.doesNotMatch(yaml, /push --force/);
});
