// Name scripts and npm script entries after WHAT they check, not HOW
// (PR #11 rejected verify-formal / verify:formal; PR #12 plain-language test titles).
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPTS = path.join(REPO, "scripts");

/** @param {string} name */
export function isHowNamedScript(name) {
  const base = path.basename(name);
  // Skills under .agents/.cursor may be verify-ade-*; product runners in scripts/ are not.
  if (/^verify-/i.test(base)) return true;
  if (/^formal[-.]/i.test(base)) return true;
  if (/^verify-formal/i.test(base)) return true;
  return false;
}

test("scripts/ has no HOW-named runners (verify-* / formal-*)", () => {
  const bad = readdirSync(SCRIPTS).filter((name) => isHowNamedScript(name));
  assert.deepEqual(
    bad,
    [],
    `Name scripts after what they check (e.g. check-self-update-handoff.mjs), not the tool. Bad: ${bad.join(", ")}`,
  );
});

test("package.json has no verify:* script keys", () => {
  const pkg = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8"));
  const bad = Object.keys(pkg.scripts || {}).filter((key) => /^verify(:|$)/i.test(key));
  assert.deepEqual(
    bad,
    [],
    `npm scripts must name the subject (self-update-handoff:check), not verify:*. Bad: ${bad.join(", ")}`,
  );
});

test("PR #11 verify-formal name fails the HOW check", () => {
  assert.equal(isHowNamedScript("verify-formal.mjs"), true);
  assert.equal(isHowNamedScript("check-self-update-handoff.mjs"), false);
  assert.equal(isHowNamedScript("token-audit.js"), false);
});
