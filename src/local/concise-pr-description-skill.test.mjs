import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CANONICAL = path.join(REPO, ".agents", "skills", "concise-pr-description");

function listFiles(root) {
  assert.equal(existsSync(root), true, `missing skill folder at ${root}`);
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

test("concise-pr-description skill ships as real files under .agents", () => {
  const canonical = listFiles(CANONICAL);
  assert.ok(canonical.includes("SKILL.md"), "SKILL.md is required");
  assert.ok(canonical.includes("LICENSE"), "LICENSE is required");
  assert.ok(canonical.includes("scripts/check-pr-body.sh"), "check-pr-body.sh is required");
});

test("AGENTS.md points at the canonical concise-pr-description skill", () => {
  const agents = readFileSync(path.join(REPO, "AGENTS.md"), "utf8");
  assert.match(agents, /\.agents\/skills\/concise-pr-description/);
  const skill = readFileSync(path.join(CANONICAL, "SKILL.md"), "utf8");
  assert.match(skill, /^---\r?\nname: concise-pr-description\r?\n/);
  assert.match(skill, /author:\s*Saadiq Horton/);
  assert.match(skill, /license:\s*MIT/);
});
