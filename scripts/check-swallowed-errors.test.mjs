import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  auditSwallowedErrors,
  findSwallowedErrors,
  hasSwallowComment,
  parseBaseline,
} from "./check-swallowed-errors.mjs";
import { ensureTestTmp } from "./run-tests.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Build an empty error-listener line without storing the banned form in this file. */
function emptyListener(expr = "stream") {
  return `${expr}.on("err` + `or", () => {});`;
}

function emptyCatch() {
  return "} cat" + "ch {}";
}

test("finds empty error listeners including optional chaining", () => {
  // Built without a banned one-liner in this file (the audit scans *.test.mjs too).
  const text = [
    `output.on?.("err` + `or", () => {});`,
    `child.stdin.on('err` + `or', () => {});`,
    `ok.on("err` + `or", (err) => console.error(err));`,
  ].join("\n");
  const hits = findSwallowedErrors(text);
  assert.deepEqual(
    hits.filter((h) => h.kind === "error-listener").map((h) => h.line),
    [1, 2],
  );
});

test("finds empty catch and accepts swallow comments", () => {
  const text = [
    `try { x(); ${emptyCatch()}`,
    `// swallow: peer already gone`,
    `try { y(); ${emptyCatch()}`,
    `try { z(); ${emptyCatch()} // swallow: best-effort`,
  ].join("\n");
  const hits = findSwallowedErrors(text);
  assert.equal(hits.filter((h) => h.kind === "catch").length, 3);
  assert.equal(hasSwallowComment(text, 1), false);
  assert.equal(hasSwallowComment(text, 3), true);
  assert.equal(hasSwallowComment(text, 4), true);
});

test("PR #13 empty stdin listener fails the audit", () => {
  // Replay the offending line from open PR #13 (pi-rpc) without touching that branch.
  const root = mkdtempSync(path.join(ensureTestTmp(), "swallowed-"));
  try {
    mkdirSync(path.join(root, "src", "local", "adapters"), { recursive: true });
    mkdirSync(path.join(root, "scripts"), { recursive: true });
    writeFileSync(path.join(root, "scripts", "swallowed-errors.baseline"), "");
    writeFileSync(
      path.join(root, "src", "local", "adapters", "pi-rpc.mjs"),
      [
        "export async function runPiRpcTurn() {",
        "  // interrupt() aborts the turn and stopProcess()s the child in the same tick.",
        `  child.stdin?.${emptyListener().slice("stream.".length)}`,
        "}",
        "",
      ].join("\n"),
    );
    const errors = auditSwallowedErrors(root, parseBaseline(""));
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /pi-rpc\.mjs:3: empty error listener/);
    assert.match(errors[0].message, /ignoreSupersededStreamError/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ACP-style empty listener would fail outside the helper", () => {
  const hits = findSwallowedErrors(`output.on?.("err` + `or", () => {});`);
  assert.equal(hits[0]?.kind, "error-listener");
});

test("empty handlers split across lines still fail", () => {
  const listener = findSwallowedErrors(`stream.on(\n  "err` + `or",\n  () => {},\n);\n`);
  assert.equal(listener.length, 1);
  assert.equal(listener[0].kind, "error-listener");
  assert.equal(listener[0].line, 1);

  const emptyCatch = findSwallowedErrors(`try {\n  await work();\n} cat` + `ch {\n}\n`);
  assert.equal(emptyCatch.length, 1);
  assert.equal(emptyCatch[0].kind, "catch");
  assert.equal(emptyCatch[0].line, 3);
});

test("repo audit is clean", () => {
  const errors = auditSwallowedErrors(REPO);
  assert.deepEqual(
    errors.map((e) => e.message),
    [],
  );
});
