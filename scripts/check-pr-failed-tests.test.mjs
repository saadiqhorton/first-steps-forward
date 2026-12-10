// Earlier PR CI failures must fail the check unless ledgered; PR #16's dictation
// flake is the recorded proof.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  evaluatePrFailedTests,
  failuresFromFixture,
  parseJUnitFailures,
  parseSpecLogFailures,
  normalizeLedger,
  isExpired,
} from "./check-pr-failed-tests.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts", "check-pr-failed-tests.mjs");
const fixture = path.join(root, "src", "local", "fixtures", "pr-16-earlier-failures");
const ledger = path.join(root, "ci", "flake-ledger.json");
const DICTATION = "dictation records from the chosen mic and writes speech at the caret";

test("parseJUnitFailures reads failed testcase names", () => {
  const xml = `<?xml version="1.0"?><testsuites>
    <testcase name="ok one" time="0.1" classname="t"/>
    <testcase name="${DICTATION}" time="1" classname="t"><failure message="x">x</failure></testcase>
  </testsuites>`;
  assert.deepEqual(parseJUnitFailures(xml), [DICTATION]);
});

test("parseSpecLogFailures reads the node --test failing-tests list", () => {
  const log = `
✔ other (1ms)
✖ ${DICTATION} (7927.295242ms)
ℹ fail 1
✖ failing tests:
✖ ${DICTATION} (7927.295242ms)
  AssertionError [ERR_ASSERTION]: timed out
`;
  assert.deepEqual(parseSpecLogFailures(log), [DICTATION]);
});

test("parseSpecLogFailures ignores ESLint problem summaries in Actions logs", () => {
  const log = `
2026-12-10T03:46:25.9824695Z ✖ 57 problems (0 errors, 57 warnings)
2026-12-10T03:50:28.5722998Z ✖ failing tests:
2026-12-10T03:50:28.5724588Z ✖ ${DICTATION} (7927.295242ms)
`;
  assert.deepEqual(parseSpecLogFailures(log), [DICTATION]);
});

test("PR #16 fixture lists the dictation failure on the real run URLs", async () => {
  const failures = await failuresFromFixture(fixture);
  assert.ok(failures.some((f) => f.test === DICTATION && String(f.runId) === "48466634523"));
  assert.ok(
    failures.some(
      (f) =>
        f.test === DICTATION &&
        f.runUrl === "https://github.com/saadiqhorton/first-steps-forward/actions/runs/48466634523",
    ),
  );
});

test("empty ledger fails naming the dictation test (real PR #16 mistake)", async () => {
  const failures = await failuresFromFixture(fixture);
  const result = evaluatePrFailedTests({ failures, ledger: [], now: new Date("2026-12-10") });
  assert.equal(result.ok, false);
  assert.match(
    result.message,
    /dictation records from the chosen mic and writes speech at the caret/,
  );
  assert.match(result.message, /48466634523/);
});

test("seeded flake ledger covers the dictation test before expiry", async () => {
  const failures = await failuresFromFixture(fixture);
  const entries = normalizeLedger(JSON.parse(readFileSync(ledger, "utf8")));
  const result = evaluatePrFailedTests({
    failures,
    ledger: entries,
    now: new Date("2026-12-10T12:00:00Z"),
  });
  assert.equal(result.ok, true, result.message);
});

test("expired ledger entries fail even when they name the test", () => {
  const ledgerEntries = [
    {
      test: DICTATION,
      reason: "temporary",
      expires: "2026-12-01",
      issue: "https://github.com/saadiqhorton/first-steps-forward/issues/17",
    },
  ];
  assert.equal(isExpired("2026-12-01", new Date("2026-12-10")), true);
  const result = evaluatePrFailedTests({
    failures: [
      {
        test: DICTATION,
        runId: 1,
        runUrl: "https://github.com/saadiqhorton/first-steps-forward/actions/runs/1",
      },
    ],
    ledger: ledgerEntries,
    now: new Date("2026-12-10"),
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /Expired flake-ledger/);
  assert.match(result.message, /dictation/);
});

test("check-pr-failed-tests.mjs --fixture with empty ledger exits 1 naming dictation", () => {
  const tmp = path.join(root, "test-tmp");
  mkdirSync(tmp, { recursive: true });
  const emptyLedger = path.join(tmp, "empty-flake-ledger.json");
  writeFileSync(emptyLedger, '{"entries":[]}\n');
  const out = spawnSync(process.execPath, [script, "--fixture", fixture, "--ledger", emptyLedger], {
    encoding: "utf8",
    cwd: root,
  });
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /dictation records from the chosen mic and writes speech at the caret/);
  assert.match(out.stdout, /48466634523/);
});

test("check-pr-failed-tests.mjs --fixture with seeded ledger exits 0", () => {
  const out = spawnSync(process.execPath, [script, "--fixture", fixture, "--ledger", ledger], {
    encoding: "utf8",
    cwd: root,
  });
  assert.equal(out.status, 0, out.stdout + out.stderr);
});
