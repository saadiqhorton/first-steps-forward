import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CANONICAL = path.join(REPO, ".agents", "skills", "verify-ade-harnesses");
const MIRROR = path.join(REPO, ".cursor", "skills", "verify-ade-harnesses");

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

test("verify-ade-harnesses skill is an identical real-file copy under .agents and .cursor", () => {
  const canonical = listFiles(CANONICAL);
  const mirror = listFiles(MIRROR);
  assert.deepEqual(canonical, mirror, "both copies must contain the same relative paths");
  assert.ok(canonical.includes("SKILL.md"), "SKILL.md is required");
  assert.ok(
    canonical.some((file) => file.startsWith("features/")),
    "features/ map is required",
  );
  assert.ok(
    canonical.some((file) => file.startsWith("bin/") && file.endsWith(".mjs")),
    "helper scripts are required",
  );
  for (const rel of canonical) {
    const left = readFileSync(path.join(CANONICAL, rel));
    const right = readFileSync(path.join(MIRROR, rel));
    assert.equal(Buffer.compare(left, right), 0, `${rel} differs between .agents and .cursor`);
  }
});

test("AGENTS.md points every coding agent at the canonical harness skill", () => {
  const agents = readFileSync(path.join(REPO, "AGENTS.md"), "utf8");
  assert.match(agents, /\.agents\/skills\/verify-ade-harnesses/);
  const skill = readFileSync(path.join(CANONICAL, "SKILL.md"), "utf8");
  assert.match(skill, /^---\r?\nname: verify-ade-harnesses\r?\n/);
  assert.match(
    skill,
    /node \.agents\/skills\/verify-ade-harnesses\/bin\/verify-ade-harnesses\.mjs/,
  );
  assert.doesNotMatch(skill, /\/opt\/cursor/);
  assert.doesNotMatch(skill, /\/maintain-verification-skill/);
});
