import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CANONICAL = path.join(REPO, ".agents", "skills", "verify-fsf-harnesses");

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

test("verify-fsf-harnesses skill ships as real files under .agents", () => {
  const canonical = listFiles(CANONICAL);
  assert.ok(canonical.includes("SKILL.md"), "SKILL.md is required");
  assert.ok(
    canonical.some((file) => file.startsWith("features/")),
    "features/ map is required",
  );
  assert.ok(
    canonical.some((file) => file.startsWith("bin/") && file.endsWith(".mjs")),
    "helper scripts are required",
  );
});

test("AGENTS.md points every coding agent at the canonical harness skill", () => {
  const agents = readFileSync(path.join(REPO, "AGENTS.md"), "utf8");
  assert.match(agents, /\.agents\/skills\/verify-fsf-harnesses/);
  const skill = readFileSync(path.join(CANONICAL, "SKILL.md"), "utf8");
  assert.match(skill, /^---\r?\nname: verify-fsf-harnesses\r?\n/);
  assert.match(
    skill,
    /node \.agents\/skills\/verify-fsf-harnesses\/bin\/verify-fsf-harnesses\.mjs/,
  );
  assert.doesNotMatch(skill, /\/opt\/cursor/);
  assert.doesNotMatch(skill, /\/maintain-verification-skill/);
});
