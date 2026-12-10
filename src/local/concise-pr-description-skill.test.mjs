// Keep .agents and .cursor copies of concise-pr-description byte-identical
// (same mechanism as verify-ade-*-skill.test.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CANONICAL = path.join(REPO, ".agents", "skills", "concise-pr-description");
const MIRROR = path.join(REPO, ".cursor", "skills", "concise-pr-description");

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

test("concise-pr-description skill is an identical real-file copy under .agents and .cursor", () => {
  const canonical = listFiles(CANONICAL);
  const mirror = listFiles(MIRROR);
  assert.deepEqual(canonical, mirror, "both copies must contain the same relative paths");
  assert.ok(canonical.includes("SKILL.md"), "SKILL.md is required");
  assert.ok(canonical.includes("LICENSE"), "LICENSE is required");
  assert.ok(canonical.includes("scripts/check-pr-body.sh"), "check-pr-body.sh is required");
  for (const rel of canonical) {
    const left = readFileSync(path.join(CANONICAL, rel));
    const right = readFileSync(path.join(MIRROR, rel));
    assert.equal(Buffer.compare(left, right), 0, `${rel} differs between .agents and .cursor`);
  }
});

test("AGENTS.md points at the canonical concise-pr-description skill", () => {
  const agents = readFileSync(path.join(REPO, "AGENTS.md"), "utf8");
  assert.match(agents, /\.agents\/skills\/concise-pr-description/);
  const skill = readFileSync(path.join(CANONICAL, "SKILL.md"), "utf8");
  assert.match(skill, /^---\r?\nname: concise-pr-description\r?\n/);
  assert.match(skill, /author:\s*Saadiq Horton/);
  assert.match(skill, /license:\s*MIT/);
});
