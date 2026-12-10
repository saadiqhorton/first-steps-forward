import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditSubjectNames, bannedNameMatch } from "./check-subject-names.mjs";
import { ensureTestTmp } from "./run-tests.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("PR #11 verify-formal path is banned", () => {
  const hit = bannedNameMatch("scripts/verify-formal.mjs");
  assert.ok(hit);
  assert.match(hit.message, /subject/);
});

test("PR #11 formal/ models folder is banned", () => {
  const hit = bannedNameMatch("formal/self-update-handoff/AdeSelfUpdateHandoff.tla");
  assert.ok(hit);
});

test("PR #12 browser-z-paint name is banned", () => {
  const hit = bannedNameMatch("src/components/ade/browser/browser-z-paint.integration.test.mjs");
  assert.ok(hit);
  assert.match(hit.message, /layer-order/);
});

test("allowed subject names pass", () => {
  assert.equal(bannedNameMatch("scripts/check-self-update-handoff.mjs"), null);
  assert.equal(bannedNameMatch("models/self-update-handoff/SelfUpdateHandoff.tla"), null);
  assert.equal(
    bannedNameMatch("src/components/ade/browser/browser-layer-order.integration.test.mjs"),
    null,
  );
  assert.equal(bannedNameMatch(".agents/skills/verify-ade-harnesses/SKILL.md"), null);
});

test("fixture with PR #11 and #12 names fails the audit", () => {
  const root = mkdtempSync(path.join(ensureTestTmp(), "names-"));
  try {
    mkdirSync(path.join(root, "scripts"), { recursive: true });
    mkdirSync(path.join(root, "formal", "self-update-handoff"), { recursive: true });
    mkdirSync(path.join(root, "src", "components", "ade", "browser"), { recursive: true });
    writeFileSync(path.join(root, "scripts", "verify-formal.mjs"), "// bad\n");
    writeFileSync(path.join(root, "formal", "self-update-handoff", "x.tla"), "----\n");
    writeFileSync(
      path.join(
        root,
        "src",
        "components",
        "ade",
        "browser",
        "browser-z-paint.integration.test.mjs",
      ),
      "import test from 'node:test';\n",
    );
    writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: { "verify-formal": "node scripts/verify-formal.mjs" } }),
    );
    const errors = auditSubjectNames(root);
    const messages = errors.map((e) => e.message).join("\n");
    assert.match(messages, /verify-formal/);
    assert.match(messages, /formal\//);
    assert.match(messages, /z-paint/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("repo audit is clean", () => {
  assert.deepEqual(
    auditSubjectNames(REPO).map((e) => e.message),
    [],
  );
});
