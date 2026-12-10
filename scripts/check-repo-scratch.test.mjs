import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditRepoScratch, findRepoScratchProblems } from "./check-repo-scratch.mjs";
import { ensureTestTmp } from "./run-tests.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("PR #7 style /opt/cursor artifacts path fails", () => {
  const banned = "/opt/" + "cursor/artifacts";
  const problems = findRepoScratchProblems(
    `const dir = existsSync("${banned}") ? "${banned}" : "";\n`,
    "src/components/ade/agent-traces.integration.test.mjs",
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0].message, /artifactsDir/);
});

test("fixture with leftover picker /opt/cursor fails the audit", () => {
  const root = mkdtempSync(path.join(ensureTestTmp(), "scratch-"));
  try {
    const dir = path.join(root, "src", "components", "ade");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, "agent-picker.integration.test.mjs"),
      `const screenshotDir = existsSync("/opt/cursor/artifacts") ? "/opt/cursor/artifacts" : "";\n`,
    );
    const errors = auditRepoScratch(root);
    assert.ok(errors.some((e) => /agent-picker/.test(e.message) && /opt\/cursor/.test(e.message)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("repo audit is clean", () => {
  assert.deepEqual(
    auditRepoScratch(REPO).map((e) => e.message),
    [],
  );
});
