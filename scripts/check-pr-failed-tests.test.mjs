// Earlier PR CI failures must fail the check unless ledgered; PR #16's dictation
// flake is the recorded proof. Re-run of the same run id (attempt 1 fail, attempt 2
// green) must still fail with an empty ledger.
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
  maxAttemptToInspect,
  pickAttemptArtifact,
  attemptRunUrl,
  runBelongsToPr,
} from "./check-pr-failed-tests.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts", "check-pr-failed-tests.mjs");
const fixture = path.join(root, "src", "local", "fixtures", "pr-16-earlier-failures");
const rerunFixture = path.join(root, "src", "local", "fixtures", "pr-rerun-same-run-id");
const unnamedFixture = path.join(root, "src", "local", "fixtures", "pr-failed-unnamed-attempt");
const otherForkFixture = path.join(root, "src", "local", "fixtures", "pr-other-fork-same-branch");
const liveLedger = path.join(root, "ci", "flake-ledger.json");
const seededLedger = path.join(
  root,
  "src",
  "local",
  "fixtures",
  "flake-ledger-dictation-seeded.json",
);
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

test("maxAttemptToInspect skips the current run's latest attempt only", () => {
  assert.equal(
    maxAttemptToInspect(
      { id: 48471109807, run_attempt: 2 },
      { currentRunId: 48471109807, currentRunAttempt: 2 },
    ),
    1,
  );
  assert.equal(
    maxAttemptToInspect(
      { id: 48471109807, run_attempt: 2 },
      { currentRunId: 999, currentRunAttempt: 1 },
    ),
    2,
  );
  assert.equal(
    maxAttemptToInspect({ id: 1, run_attempt: 1 }, { currentRunId: 1, currentRunAttempt: 1 }),
    0,
  );
});

test("pickAttemptArtifact prefers per-attempt names and legacy attempt-1 names", () => {
  const artifacts = [
    { name: "test-results-9-1", expired: false },
    { name: "test-results-9-2", expired: false },
    { name: "test-results-8", expired: false },
  ];
  assert.equal(pickAttemptArtifact(artifacts, 9, 2)?.name, "test-results-9-2");
  assert.equal(pickAttemptArtifact(artifacts, 9, 1)?.name, "test-results-9-1");
  assert.equal(pickAttemptArtifact(artifacts, 8, 1)?.name, "test-results-8");
  assert.equal(pickAttemptArtifact(artifacts, 8, 2), null);
});

test("runBelongsToPr rejects another fork's run with the same branch name", () => {
  const ours = {
    id: 200,
    head_branch: "patch-1",
    head_repository: { full_name: "saadiqhorton/first-steps-forward" },
    pull_requests: [{ number: 18 }],
  };
  const theirs = {
    id: 100,
    head_branch: "patch-1",
    head_repository: { full_name: "other-user/first-steps-forward" },
    pull_requests: [{ number: 99 }],
  };
  const ctx = {
    prNumber: 18,
    headRepo: "saadiqhorton/first-steps-forward",
    headBranch: "patch-1",
  };
  assert.equal(runBelongsToPr(ours, ctx), true);
  assert.equal(runBelongsToPr(theirs, ctx), false);
});

test("other-fork same-branch failures are ignored for this PR", async () => {
  const { failures, unnamed } = await failuresFromFixture(otherForkFixture);
  assert.deepEqual(failures, []);
  assert.deepEqual(unnamed, []);
  const result = evaluatePrFailedTests({
    failures,
    unnamed,
    ledger: [],
    now: new Date("2026-12-10"),
  });
  assert.equal(result.ok, true, result.message);
});

test("PR #16 fixture lists the dictation failure on the real run URLs", async () => {
  const { failures } = await failuresFromFixture(fixture);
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
  const { failures, unnamed } = await failuresFromFixture(fixture);
  const result = evaluatePrFailedTests({
    failures,
    unnamed,
    ledger: [],
    now: new Date("2026-12-10"),
  });
  assert.equal(result.ok, false);
  assert.match(
    result.message,
    /dictation records from the chosen mic and writes speech at the caret/,
  );
  assert.match(result.message, /48466634523/);
});

test("same run id rerun: attempt 1 dictation failure still fails with empty ledger", async () => {
  const { failures, unnamed } = await failuresFromFixture(rerunFixture);
  assert.equal(unnamed.length, 0);
  assert.ok(
    failures.some((f) => f.test === DICTATION && f.runId === 48471109807 && f.attempt === 1),
    JSON.stringify(failures),
  );
  assert.ok(
    failures.every((f) => f.attempt !== 2),
    "attempt 2 is the current green attempt and must be skipped",
  );
  const result = evaluatePrFailedTests({
    failures,
    unnamed,
    ledger: [],
    now: new Date("2026-12-10"),
  });
  assert.equal(result.ok, false);
  assert.match(
    result.message,
    /dictation records from the chosen mic and writes speech at the caret/,
  );
  assert.match(result.message, /48471109807/);
  assert.match(result.message, /attempt 1/);
});

test("failed attempt with no JUnit or log names fails closed", async () => {
  const { failures, unnamed } = await failuresFromFixture(unnamedFixture);
  assert.equal(failures.length, 0);
  assert.equal(unnamed.length, 1);
  const result = evaluatePrFailedTests({
    failures,
    unnamed,
    ledger: [],
    now: new Date("2026-12-10"),
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /no named tests/i);
  assert.match(result.message, /111/);
});

test("live flake ledger is empty once the dictation race is fixed", () => {
  const raw = JSON.parse(readFileSync(liveLedger, "utf8"));
  assert.deepEqual(raw.entries, []);
});

test("seeded fixture ledger covers the dictation test before expiry", async () => {
  const { failures, unnamed } = await failuresFromFixture(fixture);
  const entries = normalizeLedger(JSON.parse(readFileSync(seededLedger, "utf8")));
  const result = evaluatePrFailedTests({
    failures,
    unnamed,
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
        attempt: 1,
        runUrl: attemptRunUrl(
          "https://github.com/saadiqhorton/first-steps-forward/actions/runs/1",
          1,
        ),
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

test("check-pr-failed-tests.mjs rerun fixture with empty ledger exits 1", () => {
  const tmp = path.join(root, "test-tmp");
  mkdirSync(tmp, { recursive: true });
  const emptyLedger = path.join(tmp, "empty-flake-ledger-rerun.json");
  writeFileSync(emptyLedger, '{"entries":[]}\n');
  const out = spawnSync(
    process.execPath,
    [script, "--fixture", rerunFixture, "--ledger", emptyLedger],
    { encoding: "utf8", cwd: root },
  );
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /dictation records from the chosen mic and writes speech at the caret/);
  assert.match(out.stdout, /48471109807/);
});

test("check-pr-failed-tests.mjs --fixture with seeded ledger exits 0", () => {
  const out = spawnSync(
    process.execPath,
    [script, "--fixture", fixture, "--ledger", seededLedger],
    {
      encoding: "utf8",
      cwd: root,
    },
  );
  assert.equal(out.status, 0, out.stdout + out.stderr);
});

test("check-pr-failed-tests.mjs --fixture with live empty ledger still fails PR #16 history", () => {
  const out = spawnSync(process.execPath, [script, "--fixture", fixture, "--ledger", liveLedger], {
    encoding: "utf8",
    cwd: root,
  });
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /dictation records from the chosen mic and writes speech at the caret/);
  assert.match(out.stdout, /48466634523/);
});

test("check-pr-failed-tests.mjs rerun fixture with seeded ledger exits 0", () => {
  const out = spawnSync(
    process.execPath,
    [script, "--fixture", rerunFixture, "--ledger", seededLedger],
    {
      encoding: "utf8",
      cwd: root,
    },
  );
  assert.equal(out.status, 0, out.stdout + out.stderr);
});
