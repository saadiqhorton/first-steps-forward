// Earlier PR CI failures must fail the check unless ledgered or declared fixed;
// PR #16's dictation flake is the recorded proof. Same-SHA re-runs stay blocked;
// later-commit greens need an earlier-failure-fixed marker.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  evaluatePrFailedTests,
  failuresFromGithub,
  failuresFromFixture,
  parseJUnitFailures,
  parseSpecLogFailures,
  fullSuiteConclusion,
  hasTestFailureEvidence,
  parseEarlierFailureFixedMarkers,
  normalizeLedger,
  isExpired,
  maxAttemptToInspect,
  pickAttemptArtifact,
  attemptRunUrl,
  runBelongsToPr,
  shaMatches,
  commitIsAfter,
} from "./check-pr-failed-tests.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts", "check-pr-failed-tests.mjs");
const fixture = path.join(root, "src", "local", "fixtures", "pr-16-earlier-failures");
const rerunFixture = path.join(root, "src", "local", "fixtures", "pr-rerun-same-run-id");
const unnamedFixture = path.join(root, "src", "local", "fixtures", "pr-failed-unnamed-attempt");
const otherForkFixture = path.join(root, "src", "local", "fixtures", "pr-other-fork-same-branch");
const laterFixFixture = path.join(root, "src", "local", "fixtures", "pr-later-commit-fix");
const laterFixMarkedFixture = path.join(
  root,
  "src",
  "local",
  "fixtures",
  "pr-later-commit-fix-with-marker",
);
const unknownShaFixture = path.join(
  root,
  "src",
  "local",
  "fixtures",
  "pr-fixed-marker-unknown-sha",
);
const liveLedger = path.join(root, "ci", "flake-ledger.json");
const seededLedger = path.join(
  root,
  "src",
  "local",
  "fixtures",
  "flake-ledger-dictation-seeded.json",
);
const DICTATION = "dictation records from the chosen mic and writes speech at the caret";
const emptyLedgerPath = () => {
  const tmp = path.join(root, "test-tmp");
  mkdirSync(tmp, { recursive: true });
  const p = path.join(tmp, `empty-flake-ledger-${process.pid}-${Date.now()}.json`);
  writeFileSync(p, '{"entries":[]}\n');
  return p;
};

function mockGithubRun({ runConclusion, suiteConclusion, logsStatus = 500 }) {
  const sha = "b".repeat(40);
  const runUrl = "https://github.com/saadiqhorton/first-steps-forward/actions/runs/9002";
  const fetchImpl = async (input) => {
    const url = new URL(String(input));
    let body;
    if (url.pathname.endsWith("/pulls/78/commits")) {
      body = [{ sha }];
    } else if (url.pathname.endsWith("/actions/runs")) {
      body = {
        workflow_runs: [
          {
            id: 9002,
            name: "CI",
            path: ".github/workflows/ci.yml",
            head_sha: sha,
            head_branch: "feat/ssh-hosts",
            head_repository: { full_name: "saadiqhorton/first-steps-forward" },
            pull_requests: [{ number: 78 }],
            run_attempt: 1,
            created_at: "2026-12-21T23:00:00Z",
            html_url: runUrl,
          },
        ],
      };
    } else if (url.pathname.endsWith("/attempts/1")) {
      body = {
        status: "completed",
        conclusion: runConclusion,
        run_started_at: "2026-12-21T23:00:00Z",
        html_url: runUrl,
      };
    } else if (url.pathname.endsWith("/attempts/1/jobs") && suiteConclusion) {
      body = { jobs: [{ name: "Full suite", conclusion: suiteConclusion }] };
    } else if (url.pathname.endsWith("/artifacts")) {
      body = { artifacts: [] };
    } else if (url.pathname.endsWith("/attempts/1/logs")) {
      return new Response("logs unavailable", { status: logsStatus });
    } else {
      assert.fail(`Unexpected GitHub API request: ${url}`);
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { fetchImpl, sha };
}

function collectMockGithubRun(fetchImpl) {
  return failuresFromGithub({
    owner: "saadiqhorton",
    repo: "first-steps-forward",
    branch: "feat/ssh-hosts",
    token: "test-token",
    prNumber: 78,
    headRepo: "saadiqhorton/first-steps-forward",
    fetchImpl,
  });
}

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

test("parseSpecLogFailures strips GitHub job and step prefixes", () => {
  const log = `Full suite\tDesktop check\t\uFEFF2026-12-21T23:55:58.3648942Z ✖ failing tests:
Full suite\tDesktop check\t2026-12-21T23:55:58.3650012Z ✖ ${DICTATION} (60000.955159ms)
`;
  assert.deepEqual(parseSpecLogFailures(log), [DICTATION]);
});

test("fullSuiteConclusion distinguishes a passing test job from a failed PR gate", () => {
  assert.equal(
    fullSuiteConclusion([
      { name: "Earlier PR failures", conclusion: "failure" },
      { name: "Full suite", conclusion: "success" },
    ]),
    "success",
  );
  assert.equal(fullSuiteConclusion([{ name: "Full suite", conclusion: "failure" }]), "failure");
  assert.equal(fullSuiteConclusion([{ name: "Leftover names", conclusion: "success" }]), null);
});

test("hasTestFailureEvidence ignores lint failures and recognizes node test failures", () => {
  assert.equal(
    hasTestFailureEvidence(
      "Full suite\tDesktop check\t2026-12-22T00:38:01Z ✖ 1 problem (1 error, 0 warnings)",
    ),
    false,
  );
  assert.equal(
    hasTestFailureEvidence(`Full suite\tDesktop check\t2026-12-22T00:38:01Z ℹ fail 1
Full suite\tDesktop check\t2026-12-22T00:38:02Z ✖ failing tests:`),
    true,
  );
});

test("failuresFromGithub treats a passing Full suite job as green when the PR gate fails", async () => {
  const sha = "a".repeat(40);
  const fetchImpl = async (input) => {
    const url = new URL(String(input));
    let body;
    if (url.pathname.endsWith("/pulls/78/commits")) {
      body = [{ sha }];
    } else if (url.pathname.endsWith("/actions/runs")) {
      body = {
        workflow_runs: [
          {
            id: 9001,
            name: "CI",
            path: ".github/workflows/ci.yml",
            head_sha: sha,
            head_branch: "feat/ssh-hosts",
            head_repository: { full_name: "saadiqhorton/first-steps-forward" },
            pull_requests: [{ number: 78 }],
            run_attempt: 1,
            created_at: "2026-12-21T23:00:00Z",
            html_url: "https://github.com/saadiqhorton/first-steps-forward/actions/runs/9001",
          },
        ],
      };
    } else if (url.pathname.endsWith("/attempts/1")) {
      body = {
        status: "completed",
        conclusion: "failure",
        run_started_at: "2026-12-21T23:00:00Z",
        html_url: "https://github.com/saadiqhorton/first-steps-forward/actions/runs/9001",
      };
    } else if (url.pathname.endsWith("/attempts/1/jobs")) {
      body = {
        jobs: [
          { name: "Earlier PR failures", conclusion: "failure" },
          { name: "Full suite", conclusion: "success" },
        ],
      };
    } else {
      assert.fail(`Unexpected GitHub API request: ${url}`);
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const collected = await failuresFromGithub({
    owner: "saadiqhorton",
    repo: "first-steps-forward",
    branch: "feat/ssh-hosts",
    token: "test-token",
    prNumber: 78,
    headRepo: "saadiqhorton/first-steps-forward",
    fetchImpl,
  });
  assert.deepEqual(collected.failures, []);
  assert.deepEqual(collected.unnamed, []);
  assert.deepEqual(
    collected.successes.map(({ headSha, runId, attempt }) => ({ headSha, runId, attempt })),
    [{ headSha: sha, runId: 9001, attempt: 1 }],
  );
});

test("failuresFromGithub skips the jobs request when the workflow already succeeded", async () => {
  const { fetchImpl, sha } = mockGithubRun({ runConclusion: "success", suiteConclusion: null });
  const collected = await collectMockGithubRun(fetchImpl);
  assert.deepEqual(collected.failures, []);
  assert.deepEqual(collected.unnamed, []);
  assert.equal(collected.successes[0]?.headSha, sha);
});

test("failuresFromGithub records a failed suite as unnamed when logs cannot be downloaded", async () => {
  const { fetchImpl } = mockGithubRun({ runConclusion: "failure", suiteConclusion: "failure" });
  const collected = await collectMockGithubRun(fetchImpl);
  assert.deepEqual(collected.failures, []);
  assert.equal(collected.unnamed.length, 1);
  assert.match(
    collected.unnamed[0]?.reason ?? "",
    /no JUnit artifact and log parse found no test names/,
  );
});

test("parseEarlierFailureFixedMarkers reads test @ sha HTML comments", () => {
  const body = `
<!-- earlier-failure-fixed: ${DICTATION} @ 2222222222222222222222222222222222222222 -->
<!-- earlier-failure-fixed: other test @ abcdef0 -->
`;
  assert.deepEqual(parseEarlierFailureFixedMarkers(body), [
    { test: DICTATION, sha: "2222222222222222222222222222222222222222" },
    { test: "other test", sha: "abcdef0" },
  ]);
});

test("shaMatches and commitIsAfter compare abbreviated SHAs in PR order", () => {
  const commits = ["1111111111111111111111111111111111111111", "2222222deadbeef"];
  assert.equal(shaMatches("2222222", "2222222deadbeef"), true);
  assert.equal(
    commitIsAfter("2222222deadbeef", "1111111111111111111111111111111111111111", commits),
    true,
  );
  assert.equal(
    commitIsAfter("1111111111111111111111111111111111111111", "2222222deadbeef", commits),
    false,
  );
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

test("runBelongsToPr keeps this PR via pull_requests or commit SHA; rejects forks and other PRs", () => {
  const ours = {
    id: 200,
    head_sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    head_branch: "patch-1",
    head_repository: { full_name: "saadiqhorton/first-steps-forward" },
    pull_requests: [{ number: 18 }],
  };
  const fork = {
    id: 100,
    head_sha: "ffffffffffffffffffffffffffffffffffffffff",
    head_branch: "patch-1",
    head_repository: { full_name: "other-user/first-steps-forward" },
    pull_requests: [{ number: 99 }],
  };
  const otherPr = {
    id: 150,
    head_sha: "cccccccccccccccccccccccccccccccccccccccc",
    head_branch: "patch-1",
    head_repository: { full_name: "saadiqhorton/first-steps-forward" },
    pull_requests: [{ number: 77 }],
  };
  const byShaOnly = {
    id: 180,
    head_sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    head_branch: "patch-1",
    head_repository: { full_name: "saadiqhorton/first-steps-forward" },
    pull_requests: [],
  };
  const ctx = {
    prNumber: 18,
    headRepo: "saadiqhorton/first-steps-forward",
    headBranch: "patch-1",
    prCommitShas: ["bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"],
  };
  assert.equal(runBelongsToPr(ours, ctx), true);
  assert.equal(runBelongsToPr(fork, ctx), false);
  assert.equal(runBelongsToPr(otherPr, ctx), false);
  assert.equal(runBelongsToPr(byShaOnly, ctx), true);
});

test("other-fork and other-PR same-branch failures are ignored for this PR", async () => {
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
  const { failures, unnamed, successes, prCommits, prBody } = await failuresFromFixture(fixture);
  const result = evaluatePrFailedTests({
    failures,
    successes,
    unnamed,
    prCommits,
    prBody,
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

test("same-SHA rerun green is hidden and fails with empty ledger", async () => {
  const { failures, successes, unnamed, prCommits, prBody } =
    await failuresFromFixture(rerunFixture);
  assert.equal(unnamed.length, 0);
  assert.ok(
    failures.some((f) => f.test === DICTATION && f.runId === 48471109807 && f.attempt === 1),
    JSON.stringify(failures),
  );
  assert.ok(
    successes.some((s) => s.runId === 48471109807 && s.attempt === 2),
    JSON.stringify(successes),
  );
  const result = evaluatePrFailedTests({
    failures,
    successes,
    unnamed,
    prCommits,
    prBody,
    ledger: [],
    now: new Date("2026-12-10"),
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /hidden by a later green on the same commit/i);
  assert.match(
    result.message,
    /dictation records from the chosen mic and writes speech at the caret/,
  );
  assert.match(result.message, /48471109807/);
  assert.match(result.message, /attempt 1/);
});

test("later-commit fix without earlier-failure-fixed marker fails", async () => {
  const collected = await failuresFromFixture(laterFixFixture);
  assert.ok(collected.failures.some((f) => f.test === DICTATION));
  assert.ok(collected.successes.some((s) => s.headSha.startsWith("2222222")));
  const result = evaluatePrFailedTests({
    ...collected,
    ledger: [],
    now: new Date("2026-12-10"),
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /without an earlier-failure-fixed marker/i);
  assert.match(
    result.message,
    /dictation records from the chosen mic and writes speech at the caret/,
  );
});

test("later-commit fix with earlier-failure-fixed marker passes", async () => {
  const collected = await failuresFromFixture(laterFixMarkedFixture);
  const result = evaluatePrFailedTests({
    ...collected,
    ledger: [],
    now: new Date("2026-12-10"),
  });
  assert.equal(result.ok, true, result.message);
});

test("earlier-failure-fixed marker naming a SHA not on the PR fails", async () => {
  const collected = await failuresFromFixture(unknownShaFixture);
  const result = evaluatePrFailedTests({
    ...collected,
    ledger: [],
    now: new Date("2026-12-10"),
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /not commits on this PR/i);
  assert.match(result.message, /deadbeef/);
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
  const { failures, unnamed, successes, prCommits, prBody } = await failuresFromFixture(fixture);
  const entries = normalizeLedger(JSON.parse(readFileSync(seededLedger, "utf8")));
  const result = evaluatePrFailedTests({
    failures,
    successes,
    unnamed,
    prCommits,
    prBody,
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
  const emptyLedger = emptyLedgerPath();
  const out = spawnSync(process.execPath, [script, "--fixture", fixture, "--ledger", emptyLedger], {
    encoding: "utf8",
    cwd: root,
  });
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /dictation records from the chosen mic and writes speech at the caret/);
  assert.match(out.stdout, /48466634523/);
});

test("check-pr-failed-tests.mjs same-SHA rerun fixture exits 1 as hidden", () => {
  const emptyLedger = emptyLedgerPath();
  const out = spawnSync(
    process.execPath,
    [script, "--fixture", rerunFixture, "--ledger", emptyLedger],
    { encoding: "utf8", cwd: root },
  );
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /hidden by a later green on the same commit/i);
  assert.match(out.stdout, /dictation records from the chosen mic and writes speech at the caret/);
  assert.match(out.stdout, /48471109807/);
});

test("check-pr-failed-tests.mjs later-commit fix without marker exits 1", () => {
  const emptyLedger = emptyLedgerPath();
  const out = spawnSync(
    process.execPath,
    [script, "--fixture", laterFixFixture, "--ledger", emptyLedger],
    { encoding: "utf8", cwd: root },
  );
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /without an earlier-failure-fixed marker/i);
});

test("check-pr-failed-tests.mjs later-commit fix with marker exits 0", () => {
  const emptyLedger = emptyLedgerPath();
  const out = spawnSync(
    process.execPath,
    [script, "--fixture", laterFixMarkedFixture, "--ledger", emptyLedger],
    { encoding: "utf8", cwd: root },
  );
  assert.equal(out.status, 0, out.stdout + out.stderr);
});

test("check-pr-failed-tests.mjs marker with unknown SHA exits 1", () => {
  const emptyLedger = emptyLedgerPath();
  const out = spawnSync(
    process.execPath,
    [script, "--fixture", unknownShaFixture, "--ledger", emptyLedger],
    { encoding: "utf8", cwd: root },
  );
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stdout, /not commits on this PR/i);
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

test("check-pr-failed-tests.mjs same-SHA rerun with seeded ledger exits 0", () => {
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
