import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CANONICAL = path.join(REPO, ".agents", "skills", "verify-ade-self-update-formal");
const MIRROR = path.join(REPO, ".cursor", "skills", "verify-ade-self-update-formal");

function listFiles(root) {
  assert.equal(existsSync(root), true, `missing skill copy at ${root}`);
  /** @type {string[]} */
  const files = [];
  const walk = (dir, rel = "") => {
    for (const name of readdirSync(dir).sort()) {
      const nextRel = rel ? `${rel}/${name}` : name;
      const full = path.join(dir, name);
      const stat = lstatSync(full);
      assert.equal(
        stat.isSymbolicLink(),
        false,
        `${nextRel} in ${root} must be a real file, not a symlink`,
      );
      if (stat.isDirectory()) walk(full, nextRel);
      else files.push(nextRel);
    }
  };
  walk(root);
  return files;
}

test("verify-ade-self-update-formal skill is an identical real-file copy under .agents and .cursor", () => {
  const canonical = listFiles(CANONICAL);
  const mirror = listFiles(MIRROR);
  assert.deepEqual(canonical, mirror, "both copies must contain the same relative paths");
  assert.ok(canonical.includes("SKILL.md"), "SKILL.md is required");
  for (const rel of canonical) {
    const left = readFileSync(path.join(CANONICAL, rel));
    const right = readFileSync(path.join(MIRROR, rel));
    assert.equal(Buffer.compare(left, right), 0, `${rel} differs between .agents and .cursor`);
  }
});

test("AGENTS.md points every coding agent at the canonical self-update formal skill", () => {
  const agents = readFileSync(path.join(REPO, "AGENTS.md"), "utf8");
  assert.match(agents, /\.agents\/skills\/verify-ade-self-update-formal/);
  assert.match(agents, /npm run verify:formal/);
  const skill = readFileSync(path.join(CANONICAL, "SKILL.md"), "utf8");
  assert.match(skill, /^---\r?\nname: verify-ade-self-update-formal\r?\n/);
  assert.match(skill, /npm run verify:formal/);
  assert.match(skill, /pstack `\/statechart` skill/);
  assert.match(skill, /Sync commit: `cc5de8e1fdef61005e835d129162e9a0937b2041`/);
  assert.match(skill, /text sync test/);
  assert.match(skill, /if \(!u\)/);
  assert.match(skill, /bare `return;`/);
  assert.doesNotMatch(skill, /\/opt\/cursor/);
  assert.doesNotMatch(skill, /\/maintain-verification-skill/);
});
