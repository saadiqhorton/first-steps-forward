// Concise PR body skill: real past PR bodies must FAIL; a before/after rewrite must PASS.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const checker = path.join(
  root,
  ".agents",
  "skills",
  "concise-pr-description",
  "scripts",
  "check-pr-body.sh",
);
const mirror = path.join(
  root,
  ".cursor",
  "skills",
  "concise-pr-description",
  "scripts",
  "check-pr-body.sh",
);
const pr13 = path.join(root, "src", "local", "fixtures", "pr-13-body.md");
const good = path.join(root, "src", "local", "fixtures", "pr-16-good-body.md");

function check(file, extraArgs = []) {
  const result = spawnSync("sh", [checker, ...extraArgs, file], {
    encoding: "utf8",
    cwd: root,
  });
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
  };
}

test("concise-pr-description skill is vendored with an identical .cursor mirror", () => {
  assert.equal(existsSync(checker), true, `missing ${checker}`);
  assert.equal(existsSync(mirror), true, `missing ${mirror}`);
  assert.equal(readFileSync(checker, "utf8"), readFileSync(mirror, "utf8"));
  const skill = readFileSync(
    path.join(root, ".agents", "skills", "concise-pr-description", "SKILL.md"),
    "utf8",
  );
  assert.match(skill, /author:\s*Saadiq Horton/);
  assert.match(skill, /license:\s*MIT/);
  assert.equal(
    existsSync(path.join(root, ".agents", "skills", "concise-pr-description", "LICENSE")),
    true,
  );
});

test("check-pr-body.sh FAILs on PR #13's real body (banned Summary heading)", () => {
  const out = check(pr13);
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /banned heading "Summary"/);
  assert.match(out.stdout, /RESULT: FAIL/);
});

test("check-pr-body.sh PASSes on a concise before/after rewrite", () => {
  const out = check(good);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /RESULT: PASS/);
  assert.doesNotMatch(out.stdout, /^FAIL:/m);
});

test("--kind docs / --no-evidence skip evidence WARNs (skill escape flags)", () => {
  const docs = path.join(root, "src", "local", "fixtures", "pr-docs-escape-body.md");
  const bare = check(docs);
  assert.equal(bare.status, 0, bare.stdout + bare.stderr);
  assert.match(bare.stdout, /no Before\/After evidence/);
  const escaped = check(docs, ["--kind", "docs"]);
  assert.equal(escaped.status, 0, escaped.stdout + escaped.stderr);
  assert.doesNotMatch(escaped.stdout, /no Before\/After evidence/);
  assert.match(escaped.stdout, /RESULT: PASS/);
});

test("HTML comment markers in the body are what CI maps to those flags", () => {
  const workflow = readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8");
  assert.match(workflow, /<!-- concise-pr-description: no-evidence -->/);
  assert.match(workflow, /<!-- concise-pr-description: kind=/);
  const marked = [
    "<!-- concise-pr-description: kind=docs -->",
    "",
    "Updates the README install line for the local ADE binary.",
    "",
  ].join("\n");
  assert.match(marked, /^<!-- concise-pr-description: kind=docs -->$/m);
});
