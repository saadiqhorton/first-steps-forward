import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditHonestTests, findHonestTestProblems } from "./check-honest-tests.mjs";
import { ensureTestTmp } from "./run-tests.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function emitErrorCall(target = "child.stdin") {
  return `${target}.emit("err` + `or", err);`;
}

test("synthetic emit without a reason fails", () => {
  const problems = findHonestTestProblems(
    `test("x", () => {\n  ${emitErrorCall()}\n});\n`,
    "src/local/x.test.mjs",
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0].message, /synthetic \.emit\("error"\)/);
});

test("synthetic emit with a reason passes", () => {
  const problems = findHonestTestProblems(
    `test("x", () => {\n  // synthetic-error: EventEmitter stand-in has no OS pipe\n  ${emitErrorCall("child")}\n});\n`,
    "src/local/x.test.mjs",
  );
  assert.equal(problems.length, 0);
});

test("harness-dialog query with HarnessDialog stub fails", () => {
  const stub = "export const HarnessDialog = () => " + "null;";
  const query = 'await page.getByTestId("harness-dialog").waitFor();';
  const problems = findHonestTestProblems(
    `\n    ${stub}\n    ${query}\n    `,
    "src/components/ade/bad.integration.test.mjs",
  );
  assert.equal(
    problems.some((p) => p.kind === "mocked-dialog-subject"),
    true,
  );
});

test("PR #13 synthetic stdin emit fails the audit", () => {
  // Offending pattern from open PR #13 harness-steer.test.mjs (do not edit that branch).
  const root = mkdtempSync(path.join(ensureTestTmp(), "honest-"));
  try {
    const dir = path.join(root, "src", "local");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, "harness-steer.test.mjs"),
      `test("Pi RPC stdin EPIPE during abort is not an uncaught exception", async () => {
  const err = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
  ${emitErrorCall("child.stdin")}
});
`,
    );
    const errors = auditHonestTests(root);
    assert.ok(
      errors.some((e) => /harness-steer\.test\.mjs:\d+: synthetic/.test(e.message)),
      errors.map((e) => e.message).join("\n"),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("PR #9 style: dialog query plus stubbed dialog fails", () => {
  const mockLabel = "Close " + "moc" + "k";
  const problems = findHonestTestProblems(
    `
    export const HarnessDialog = ({onClose}) => <div><button onClick={onClose}>${mockLabel}</button></div>;
    const dialog = page.getByTestId("harness-dialog");
    await dialog.waitFor();
    `,
    "src/components/ade/agent-picker.integration.test.mjs",
  );
  assert.equal(
    problems.some((p) => p.kind === "mocked-dialog-subject"),
    true,
  );
});

test("repo audit is clean", () => {
  assert.deepEqual(
    auditHonestTests(REPO).map((e) => e.message),
    [],
  );
});
