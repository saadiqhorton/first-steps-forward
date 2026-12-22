// Fail a PR when earlier completed CI runs/attempts on this PR hid test failures
// by retrying the same commit until green, or left a real fix undeclared.
// Same-SHA later green = hidden (blocks) unless ledgered. Later-commit green
// clears only with `<!-- earlier-failure-fixed: <test> @ <sha> -->` where sha is
// a commit on this PR after the failing commit. Flake ledger is for known flakes.
// Prefers per-attempt JUnit artifacts; falls back to that attempt's logs. A failed
// attempt with no named tests fails closed.
import { createWriteStream } from "node:fs";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { execFileSync } from "node:child_process";
import { ensureTestTmp } from "./run-tests.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_LEDGER = path.join(REPO_ROOT, "ci", "flake-ledger.json");
const WORKFLOW_FILE = "ci.yml";
const JUNIT_ARTIFACT_PREFIX = "test-results";
const FIXED_MARKER_RE = /<!--\s*earlier-failure-fixed:\s*(.+?)\s+@\s*([0-9a-fA-F]{7,40})\s*-->/g;

/**
 * @param {string} xml
 * @returns {string[]}
 */
export function parseJUnitFailures(xml) {
  const names = [];
  // Non-self-closing testcases only (avoid `<testcase …/>` swallowing the next case).
  const withBody = /<testcase\b([^>]*?)(?<!\/)>([\s\S]*?)<\/testcase>/g;
  let match;
  while ((match = withBody.exec(xml))) {
    const attrs = match[1];
    const body = match[2];
    if (!/<failure\b|<error\b/.test(body)) continue;
    const name = /\bname="([^"]+)"/.exec(attrs)?.[1];
    if (name) names.push(decodeXml(name));
  }
  return [...new Set(names)];
}

/** @param {string} text */
function decodeXml(text) {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Strip CI timestamps / job prefixes so node --test lines match. */
function stripLogPrefix(line) {
  return line
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/^[^\t]*\t[^\t]*\t/, "")
    .replace(/^\uFEFF?\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+/, "");
}

/**
 * node --test spec reporter lines: "✖ name (1.2ms)" and the failing-tests list.
 * Ignores ESLint's "✖ N problems" summary.
 * @param {string} log
 * @returns {string[]}
 */
export function parseSpecLogFailures(log) {
  const names = [];
  const lines = log.split(/\r?\n/).map(stripLogPrefix);
  const isFailingTestsHeader = (line) => /✖\s+failing tests:?\s*$/.test(line.trim());
  const isTimedFailure = (line) => {
    const hit = /^\s*✖ (.+?)\s+\([\d.]+m?s\)\s*$/.exec(line);
    if (!hit) return null;
    const name = hit[1].trim();
    if (name === "failing tests" || name === "failing tests:") return null;
    if (/^\d+ problems?\b/.test(name)) return null;
    return name;
  };
  const list = lines.findIndex(isFailingTestsHeader);
  if (list >= 0) {
    for (let i = list + 1; i < lines.length; i++) {
      const name = isTimedFailure(lines[i]);
      if (name) names.push(name);
      else if (/^\s*ℹ |^test at |^Error:|^AssertionError|^\s*$/.test(lines[i])) continue;
      else break;
    }
  }
  if (!names.length) {
    for (const line of lines) {
      const name = isTimedFailure(line);
      if (name) names.push(name);
      const tap = /^\s*not ok \d+ - (.+?)(?:\s+#.*)?$/.exec(line);
      if (tap) names.push(tap[1]);
    }
  }
  return [...new Set(names)];
}

/**
 * @typedef {{ test: string, reason: string, expires: string, issue: string }} LedgerEntry
 * @typedef {{
 *   test: string,
 *   runUrl: string,
 *   runId: number,
 *   attempt?: number,
 *   headSha?: string | null,
 *   sortKey?: number,
 *   kind?: string,
 * }} NamedFailure
 * @typedef {{ runId: number, attempt: number, runUrl: string, reason: string }} UnnamedFailure
 * @typedef {{
 *   headSha: string,
 *   runId: number,
 *   attempt: number,
 *   runUrl: string,
 *   sortKey: number,
 * }} GreenAttempt
 * @typedef {{ test: string, sha: string }} FixedMarker
 * @param {unknown} raw
 * @returns {LedgerEntry[]}
 */
export function normalizeLedger(raw) {
  if (!raw || typeof raw !== "object") throw new Error("flake ledger must be a JSON object");
  const entries = /** @type {{ entries?: unknown }} */ (raw).entries;
  if (!Array.isArray(entries)) throw new Error("flake ledger must have an entries array");
  return entries.map((entry, i) => {
    if (!entry || typeof entry !== "object")
      throw new Error(`ledger entries[${i}] must be an object`);
    const row = /** @type {Record<string, unknown>} */ (entry);
    for (const key of ["test", "reason", "expires", "issue"]) {
      if (typeof row[key] !== "string" || !row[key].trim()) {
        throw new Error(`ledger entries[${i}] missing string ${key}`);
      }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(/** @type {string} */ (row.expires))) {
      throw new Error(`ledger entries[${i}] expires must be YYYY-MM-DD`);
    }
    if (
      !/^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/\d+/.test(/** @type {string} */ (row.issue))
    ) {
      throw new Error(`ledger entries[${i}] issue must be a GitHub issue URL`);
    }
    return {
      test: /** @type {string} */ (row.test),
      reason: /** @type {string} */ (row.reason),
      expires: /** @type {string} */ (row.expires),
      issue: /** @type {string} */ (row.issue),
    };
  });
}

/** @param {string} isoDate YYYY-MM-DD @param {Date} [now] */
export function isExpired(isoDate, now = new Date()) {
  const end = Date.UTC(
    Number(isoDate.slice(0, 4)),
    Number(isoDate.slice(5, 7)) - 1,
    Number(isoDate.slice(8, 10)),
    23,
    59,
    59,
    999,
  );
  return now.getTime() > end;
}

/**
 * @param {LedgerEntry[]} entries
 * @param {Date} [now]
 */
export function expiredEntries(entries, now = new Date()) {
  return entries.filter((e) => isExpired(e.expires, now));
}

/** @param {string | null | undefined} a @param {string | null | undefined} b */
export function shaMatches(a, b) {
  if (!a || !b) return false;
  const x = String(a).toLowerCase();
  const y = String(b).toLowerCase();
  return x === y || x.startsWith(y) || y.startsWith(x);
}

/**
 * @param {string} body
 * @returns {FixedMarker[]}
 */
export function parseEarlierFailureFixedMarkers(body) {
  /** @type {FixedMarker[]} */
  const out = [];
  if (!body) return out;
  FIXED_MARKER_RE.lastIndex = 0;
  let match;
  while ((match = FIXED_MARKER_RE.exec(body))) {
    out.push({ test: match[1].trim(), sha: match[2].toLowerCase() });
  }
  return out;
}

/**
 * @param {string} sha
 * @param {string[]} prCommits oldest-first
 */
export function commitIndex(sha, prCommits) {
  return prCommits.findIndex((c) => shaMatches(c, sha));
}

/**
 * True when `later` appears after `earlier` in this PR's commit list.
 * @param {string} later
 * @param {string} earlier
 * @param {string[]} prCommits
 */
export function commitIsAfter(later, earlier, prCommits) {
  const iLater = commitIndex(later, prCommits);
  const iEarlier = commitIndex(earlier, prCommits);
  return iLater >= 0 && iEarlier >= 0 && iLater > iEarlier;
}

/** @param {string} htmlUrl @param {number} attempt */
export function attemptRunUrl(htmlUrl, attempt) {
  const base = String(htmlUrl || "").replace(/\/attempts\/\d+\/?$/, "");
  if (!base) return `attempt ${attempt}`;
  if (attempt <= 1) return base;
  return `${base}/attempts/${attempt}`;
}

/**
 * Highest attempt number to inspect for failures on a run. The current run's
 * latest attempt is skipped for failure collection (n < run_attempt); other
 * runs include every completed attempt. Successes may still include the current
 * attempt when it already completed green (fixture / finished re-run).
 * @param {{ id: number, run_attempt?: number }} run
 * @param {{ currentRunId?: number | string | null, currentRunAttempt?: number | string | null }} ctx
 */
export function maxAttemptToInspect(run, { currentRunId = null, currentRunAttempt = null } = {}) {
  const latest = Number(run.run_attempt) || 1;
  const isCurrent = currentRunId != null && Number(run.id) === Number(currentRunId);
  if (!isCurrent) return latest;
  const currentAttempt = Number(currentRunAttempt) || latest;
  return Math.max(0, Math.min(latest, currentAttempt) - 1);
}

/** A workflow can fail at its historical gate while the actual test job passed. */
export function fullSuiteConclusion(jobs) {
  if (!Array.isArray(jobs)) return null;
  const fullSuite = jobs.find((job) => job?.name === "Full suite");
  return typeof fullSuite?.conclusion === "string" ? fullSuite.conclusion : null;
}

/** True only when a CI log says a test runner reported failed tests. */
export function hasTestFailureEvidence(logText) {
  return String(logText)
    .split(/\r?\n/)
    .map(stripLogPrefix)
    .some((line) => /✖\s*failing tests:/.test(line) || /ℹ\s*fail\s+[1-9]\d*\b/.test(line));
}

/**
 * Keep only workflow runs for this PR. Ignore other forks. A run counts when
 * pull_requests includes this PR number, or head_sha is one of this PR's commits.
 * @param {any} run
 * @param {{
 *   prNumber?: number | string | null,
 *   headRepo?: string | null,
 *   headBranch?: string | null,
 *   currentRunId?: number | string | null,
 *   prCommitShas?: string[] | null,
 * }} ctx
 */
export function runBelongsToPr(
  run,
  {
    prNumber = null,
    headRepo = null,
    headBranch = null,
    currentRunId = null,
    prCommitShas = null,
  } = {},
) {
  if (currentRunId != null && Number(run.id) === Number(currentRunId)) return true;
  if (headBranch && run.head_branch && run.head_branch !== headBranch) return false;
  if (headRepo) {
    const full = run.head_repository?.full_name || null;
    if (full && full !== headRepo) return false;
  }

  const hasPrFilter = prNumber != null && String(prNumber).trim() !== "";
  const commits = Array.isArray(prCommitShas) ? prCommitShas : [];
  const hasCommitFilter = commits.length > 0;

  if (hasPrFilter && Array.isArray(run.pull_requests) && run.pull_requests.length > 0) {
    if (run.pull_requests.some((pr) => Number(pr.number) === Number(prNumber))) return true;
    // Listed against other PR(s) only — not ours.
    if (!hasCommitFilter) return false;
  }

  if (hasCommitFilter) {
    const sha = run.head_sha || null;
    if (sha && commits.some((c) => shaMatches(c, sha))) return true;
  }

  if (hasPrFilter || hasCommitFilter) return false;
  // Fixture / local mode without PR identity: keep the run.
  return true;
}

/**
 * @param {{
 *   uncovered: NamedFailure[],
 *   expired: LedgerEntry[],
 *   unnamed?: UnnamedFailure[],
 *   invalidMarkers?: FixedMarker[],
 * }} report
 */
export function formatFailureReport({ uncovered, expired, unnamed = [], invalidMarkers = [] }) {
  const lines = [];
  if (invalidMarkers.length) {
    lines.push("earlier-failure-fixed markers name commit SHAs that are not commits on this PR:");
    for (const m of invalidMarkers) {
      lines.push(`  - ${m.test} @ ${m.sha}`);
    }
  }
  if (expired.length) {
    lines.push("Expired flake-ledger entries (remove or renew with a new issue):");
    for (const e of expired) {
      lines.push(`  - ${e.test} expired ${e.expires} (${e.issue})`);
    }
  }
  if (unnamed.length) {
    lines.push(
      "Failed earlier CI attempts had no named tests (no JUnit artifact and log parse found nothing):",
    );
    for (const u of unnamed) {
      lines.push(`  - run ${u.runId} attempt ${u.attempt}: ${u.reason}`);
      lines.push(`    run: ${u.runUrl}`);
    }
  }
  const hidden = uncovered.filter((f) => f.kind === "hidden");
  const undeclared = uncovered.filter((f) => f.kind === "undeclared-fix");
  const unresolved = uncovered.filter((f) => f.kind !== "hidden" && f.kind !== "undeclared-fix");
  if (hidden.length) {
    lines.push(
      "Earlier failures were hidden by a later green on the same commit (re-run / new run, same SHA):",
    );
    for (const f of hidden) pushFailureLines(lines, f);
    lines.push(
      "Ledger the flake in ci/flake-ledger.json, or fix it and push a new commit (then declare the fix).",
    );
  }
  if (undeclared.length) {
    lines.push(
      "Earlier failures later passed on a different commit without an earlier-failure-fixed marker:",
    );
    for (const f of undeclared) pushFailureLines(lines, f);
    lines.push(
      "Add `<!-- earlier-failure-fixed: <test name> @ <fixing-sha> -->` to the PR body (sha must be a commit on this PR after the failing commit), or ledger a known flake.",
    );
  }
  if (unresolved.length) {
    lines.push("Earlier CI runs on this PR failed tests that are not in ci/flake-ledger.json:");
    for (const f of unresolved) pushFailureLines(lines, f);
    lines.push(
      "Add a ledger entry (test, reason, expires YYYY-MM-DD, issue URL) or fix the flake.",
    );
  }
  return lines.join("\n");
}

/** @param {string[]} lines @param {NamedFailure} f */
function pushFailureLines(lines, f) {
  const attempt = f.attempt != null ? ` (attempt ${f.attempt})` : "";
  const sha = f.headSha ? ` @ ${f.headSha.slice(0, 7)}` : "";
  lines.push(`  - ${f.test}${attempt}${sha}`);
  lines.push(`    run: ${f.runUrl}`);
}

/**
 * @param {{
 *   failures: NamedFailure[],
 *   successes?: GreenAttempt[],
 *   ledger: LedgerEntry[],
 *   unnamed?: UnnamedFailure[],
 *   prCommits?: string[],
 *   prBody?: string,
 *   now?: Date,
 * }} args
 */
export function evaluatePrFailedTests({
  failures,
  successes = [],
  ledger,
  unnamed = [],
  prCommits = [],
  prBody = "",
  now = new Date(),
}) {
  const markers = parseEarlierFailureFixedMarkers(prBody);
  const invalidMarkers = markers.filter((m) => !prCommits.some((c) => shaMatches(c, m.sha)));
  const expired = expiredEntries(ledger, now);
  const covered = new Set(ledger.filter((e) => !isExpired(e.expires, now)).map((e) => e.test));

  /** @type {NamedFailure[]} */
  const uncovered = [];
  const seen = new Set();

  for (const f of failures) {
    if (covered.has(f.test)) continue;
    const key = `${f.test}\0${f.headSha || ""}\0${f.runId}\0${f.attempt ?? 0}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const sortKey = f.sortKey ?? 0;
    const x = f.headSha || null;

    const laterSameShaGreen = Boolean(
      x && successes.some((s) => shaMatches(s.headSha, x) && (s.sortKey ?? 0) > sortKey),
    );
    if (laterSameShaGreen) {
      uncovered.push({ ...f, kind: "hidden" });
      continue;
    }

    const laterOtherGreens = x
      ? successes.filter(
          (s) =>
            s.headSha &&
            !shaMatches(s.headSha, x) &&
            commitIsAfter(s.headSha, x, prCommits) &&
            (s.sortKey ?? 0) > sortKey,
        )
      : [];

    if (laterOtherGreens.length) {
      const cleared = markers.some(
        (m) =>
          m.test === f.test &&
          commitIsAfter(m.sha, x, prCommits) &&
          laterOtherGreens.some((s) => shaMatches(s.headSha, m.sha)),
      );
      if (cleared) continue;
      uncovered.push({ ...f, kind: "undeclared-fix" });
      continue;
    }

    uncovered.push({ ...f, kind: "unresolved" });
  }

  const ok =
    expired.length === 0 &&
    uncovered.length === 0 &&
    unnamed.length === 0 &&
    invalidMarkers.length === 0;
  return {
    ok,
    expired,
    uncovered,
    unnamed,
    invalidMarkers,
    message: ok
      ? "No unledgered earlier test failures; flake ledger entries are current."
      : formatFailureReport({ uncovered, expired, unnamed, invalidMarkers }),
  };
}

/** @param {string} ledgerPath */
export async function loadLedgerFile(ledgerPath = DEFAULT_LEDGER) {
  return normalizeLedger(JSON.parse(await readFile(ledgerPath, "utf8")));
}

/**
 * @param {string} fixtureDir
 * @returns {Promise<{
 *   failures: NamedFailure[],
 *   successes: GreenAttempt[],
 *   unnamed: UnnamedFailure[],
 *   prCommits: string[],
 *   prBody: string,
 * }>}
 */
export async function failuresFromFixture(fixtureDir) {
  const manifest = JSON.parse(await readFile(path.join(fixtureDir, "manifest.json"), "utf8"));
  /** @type {NamedFailure[]} */
  const failures = [];
  /** @type {GreenAttempt[]} */
  const successes = [];
  /** @type {UnnamedFailure[]} */
  const unnamed = [];
  const currentRunId = manifest.currentRunId ?? null;
  const currentRunAttempt = manifest.currentRunAttempt ?? null;
  const prNumber = manifest.prNumber ?? null;
  const headRepo = manifest.headRepo ?? null;
  const headBranch = manifest.headBranch ?? null;
  const prCommits = Array.isArray(manifest.prCommits)
    ? manifest.prCommits.map((s) => String(s).toLowerCase())
    : [];
  const prBody = typeof manifest.prBody === "string" ? manifest.prBody : "";

  let runOrdinal = 0;
  for (const run of manifest.runs || []) {
    runOrdinal += 1;
    if (
      !runBelongsToPr(run, {
        prNumber,
        headRepo,
        headBranch,
        currentRunId,
        prCommitShas: prCommits,
      })
    ) {
      continue;
    }
    const headSha = run.head_sha || null;
    const attempts = normalizeFixtureAttempts(run);
    const latestAttempt =
      Number(run.run_attempt) || Math.max(0, ...attempts.map((a) => Number(a.attempt) || 0)) || 1;
    const maxFailureAttempt = maxAttemptToInspect(
      { id: Number(run.id), run_attempt: latestAttempt },
      { currentRunId, currentRunAttempt },
    );
    const maxSuccessAttempt =
      currentRunId != null && Number(run.id) === Number(currentRunId)
        ? Number(currentRunAttempt) || latestAttempt
        : latestAttempt;

    for (const attemptRow of attempts) {
      const attempt = Number(attemptRow.attempt);
      if (attempt < 1) continue;
      if (attemptRow.status && attemptRow.status !== "completed") continue;
      const runUrl = attemptRunUrl(run.html_url, attempt);
      const sortKey = runOrdinal * 1000 + attempt;

      if (attemptRow.conclusion === "success") {
        if (attempt <= maxSuccessAttempt && headSha) {
          successes.push({
            headSha,
            runId: Number(run.id),
            attempt,
            runUrl,
            sortKey,
          });
        }
        continue;
      }
      if (attemptRow.conclusion !== "failure") continue;
      if (attempt > maxFailureAttempt) continue;

      let names = [];
      let hadSource = false;
      if (attemptRow.junit) {
        hadSource = true;
        const xml = await readFile(path.join(fixtureDir, attemptRow.junit), "utf8");
        names = parseJUnitFailures(xml);
      } else if (attemptRow.log) {
        hadSource = true;
        const log = await readFile(path.join(fixtureDir, attemptRow.log), "utf8");
        names = parseSpecLogFailures(log);
      }
      if (!names.length) {
        unnamed.push({
          runId: Number(run.id),
          attempt,
          runUrl,
          reason: hadSource
            ? "JUnit/log present but no failed test names parsed"
            : "no JUnit artifact and no log for this failed attempt",
        });
        continue;
      }
      for (const test of names) {
        failures.push({
          test,
          runUrl,
          runId: Number(run.id),
          attempt,
          headSha,
          sortKey,
        });
      }
    }
  }
  return {
    failures: dedupeFailures(failures),
    successes,
    unnamed,
    prCommits,
    prBody,
  };
}

/**
 * Flat `junit`/`log` on a run becomes attempt 1; otherwise use `attempts[]`.
 * @param {any} run
 */
function normalizeFixtureAttempts(run) {
  if (Array.isArray(run.attempts) && run.attempts.length) {
    return run.attempts.map((a) => ({
      attempt: Number(a.attempt),
      conclusion: a.conclusion,
      status: a.status || "completed",
      junit: a.junit,
      log: a.log,
    }));
  }
  if (run.conclusion === "failure" || run.conclusion === "success" || run.junit || run.log) {
    return [
      {
        attempt: 1,
        conclusion: run.conclusion || "failure",
        status: run.status || "completed",
        junit: run.junit,
        log: run.log,
      },
    ];
  }
  return [];
}

/** @param {NamedFailure[]} rows */
function dedupeFailures(rows) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const key = `${row.test}\0${row.runId}\0${row.attempt ?? 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

/**
 * @param {{
 *   owner: string,
 *   repo: string,
 *   branch: string,
 *   token: string,
 *   currentRunId?: number | string | null,
 *   currentRunAttempt?: number | string | null,
 *   prNumber?: number | string | null,
 *   headRepo?: string | null,
 *   fetchImpl?: typeof fetch,
 * }} opts
 */
export async function failuresFromGithub({
  owner,
  repo,
  branch,
  token,
  currentRunId = null,
  currentRunAttempt = null,
  prNumber = null,
  headRepo = null,
  fetchImpl = fetch,
}) {
  const prCommits =
    prNumber != null
      ? await listPullRequestCommitShas({
          owner,
          repo,
          prNumber,
          token,
          fetchImpl,
        })
      : [];
  const runs = (
    await listBranchCiRuns({
      owner,
      repo,
      branch,
      token,
      fetchImpl,
      currentRunId,
    })
  ).filter((run) =>
    runBelongsToPr(run, {
      prNumber,
      headRepo,
      headBranch: branch,
      currentRunId,
      prCommitShas: prCommits,
    }),
  );
  /** @type {NamedFailure[]} */
  const failures = [];
  /** @type {GreenAttempt[]} */
  const successes = [];
  /** @type {UnnamedFailure[]} */
  const unnamed = [];

  // Oldest first so sortKeys reflect history.
  const ordered = [...runs].sort((a, b) => {
    const ta = Date.parse(a.created_at || a.updated_at || 0) || 0;
    const tb = Date.parse(b.created_at || b.updated_at || 0) || 0;
    return ta - tb || Number(a.id) - Number(b.id);
  });

  let runOrdinal = 0;
  for (const run of ordered) {
    runOrdinal += 1;
    const headSha = run.head_sha || null;
    const latestAttempt = Number(run.run_attempt) || 1;
    const maxFailureAttempt = maxAttemptToInspect(run, {
      currentRunId,
      currentRunAttempt,
    });
    const maxSuccessAttempt =
      currentRunId != null && Number(run.id) === Number(currentRunId)
        ? Number(currentRunAttempt) || latestAttempt
        : latestAttempt;

    for (let attempt = 1; attempt <= Math.max(maxFailureAttempt, maxSuccessAttempt); attempt++) {
      const info = await fetchRunAttempt({
        owner,
        repo,
        runId: run.id,
        attempt,
        token,
        fetchImpl,
      });
      if (info.status !== "completed") continue;
      const runUrl = attemptRunUrl(info.html_url || run.html_url, attempt);
      const sortKey =
        (Date.parse(info.run_started_at || info.created_at || run.created_at || 0) ||
          runOrdinal * 1_000_000) + attempt;

      if (info.conclusion === "success") {
        if (attempt <= maxSuccessAttempt && headSha) {
          successes.push({
            headSha,
            runId: Number(run.id),
            attempt,
            runUrl,
            sortKey,
          });
        }
        continue;
      }

      const jobData = await ghJson(
        `https://api.github.com/repos/${owner}/${repo}/actions/runs/${run.id}/attempts/${attempt}/jobs?per_page=100`,
        token,
        fetchImpl,
      );
      const suiteConclusion = fullSuiteConclusion(jobData.jobs);
      if (suiteConclusion === "success" || (!suiteConclusion && info.conclusion === "success")) {
        if (attempt <= maxSuccessAttempt && headSha) {
          successes.push({
            headSha,
            runId: Number(run.id),
            attempt,
            runUrl,
            sortKey,
          });
        }
        continue;
      }
      if (suiteConclusion && suiteConclusion !== "failure") continue;
      if (suiteConclusion !== "failure" && info.conclusion !== "failure") continue;
      if (attempt > maxFailureAttempt) continue;

      const testResult = await failedTestsForAttempt({
        owner,
        repo,
        runId: run.id,
        attempt,
        token,
        fetchImpl,
      });
      if (!testResult.hasTestFailureEvidence) continue;
      const names = testResult.names;
      if (!names.length) {
        unnamed.push({
          runId: Number(run.id),
          attempt,
          runUrl,
          reason: "no JUnit artifact and log parse found no test names",
        });
        continue;
      }
      for (const test of names) {
        failures.push({
          test,
          runUrl,
          runId: Number(run.id),
          attempt,
          headSha,
          sortKey,
        });
      }
    }
  }
  return {
    failures: dedupeFailures(failures),
    successes,
    unnamed,
    prCommits,
  };
}

/**
 * @param {{
 *   owner: string,
 *   repo: string,
 *   prNumber: number | string,
 *   token: string,
 *   fetchImpl: typeof fetch,
 * }} args
 */
export async function listPullRequestCommitShas({ owner, repo, prNumber, token, fetchImpl }) {
  /** @type {string[]} */
  const shas = [];
  let page = 1;
  for (;;) {
    const url = new URL(`https://api.github.com/repos/${owner}/${repo}/pulls/${prNumber}/commits`);
    url.searchParams.set("per_page", "100");
    url.searchParams.set("page", String(page));
    const rows = await ghJson(url, token, fetchImpl);
    if (!Array.isArray(rows) || !rows.length) break;
    for (const row of rows) {
      if (row?.sha) shas.push(String(row.sha).toLowerCase());
    }
    if (rows.length < 100) break;
    page += 1;
    if (page > 20) break;
  }
  return shas;
}

/**
 * @param {{
 *   owner: string,
 *   repo: string,
 *   branch: string,
 *   token: string,
 *   fetchImpl: typeof fetch,
 *   currentRunId?: number | string | null,
 * }} args
 */
async function listBranchCiRuns({ owner, repo, branch, token, fetchImpl, currentRunId = null }) {
  /** @type {any[]} */
  const all = [];
  let page = 1;
  for (;;) {
    const url = new URL(`https://api.github.com/repos/${owner}/${repo}/actions/runs`);
    url.searchParams.set("branch", branch);
    url.searchParams.set("event", "pull_request");
    url.searchParams.set("per_page", "100");
    url.searchParams.set("page", String(page));
    const data = await ghJson(url, token, fetchImpl);
    const runs = (data.workflow_runs || []).filter(
      (r) => r.path === `.github/workflows/${WORKFLOW_FILE}` || r.name === "CI",
    );
    all.push(...runs);
    if (!data.workflow_runs?.length || data.workflow_runs.length < 100) break;
    page += 1;
    if (page > 20) break;
  }
  if (currentRunId != null && !all.some((r) => Number(r.id) === Number(currentRunId))) {
    const current = await ghJson(
      `https://api.github.com/repos/${owner}/${repo}/actions/runs/${currentRunId}`,
      token,
      fetchImpl,
    );
    all.push(current);
  }
  return all;
}

/**
 * @param {{ owner: string, repo: string, runId: number, attempt: number, token: string, fetchImpl: typeof fetch }} args
 */
async function fetchRunAttempt({ owner, repo, runId, attempt, token, fetchImpl }) {
  return ghJson(
    `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/attempts/${attempt}`,
    token,
    fetchImpl,
  );
}

/**
 * @param {{ owner: string, repo: string, runId: number, attempt: number, token: string, fetchImpl: typeof fetch }} args
 */
async function failedTestsForAttempt({ owner, repo, runId, attempt, token, fetchImpl }) {
  const fromArtifact = await failedTestsFromArtifact({
    owner,
    repo,
    runId,
    attempt,
    token,
    fetchImpl,
  });
  if (fromArtifact.length) return { names: fromArtifact, hasTestFailureEvidence: true };
  try {
    const logText = await downloadAttemptLogsText({
      owner,
      repo,
      runId,
      attempt,
      token,
      fetchImpl,
    });
    const names = parseSpecLogFailures(logText);
    return {
      names,
      hasTestFailureEvidence: names.length > 0 || hasTestFailureEvidence(logText),
    };
  } catch {
    return { names: [], hasTestFailureEvidence: true };
  }
}

/**
 * @param {{ owner: string, repo: string, runId: number, attempt: number, token: string, fetchImpl: typeof fetch }} args
 */
async function failedTestsFromArtifact({ owner, repo, runId, attempt, token, fetchImpl }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/artifacts?per_page=100`;
  const data = await ghJson(url, token, fetchImpl);
  const artifact = pickAttemptArtifact(data.artifacts || [], runId, attempt);
  if (!artifact) return [];
  const zipPath = await downloadToTemp(
    artifact.archive_download_url,
    token,
    fetchImpl,
    "artifact-",
  );
  try {
    const xml = extractJunitFromZip(zipPath);
    return xml ? parseJUnitFailures(xml) : [];
  } finally {
    await rm(path.dirname(zipPath), { recursive: true, force: true });
  }
}

/**
 * Prefer test-results-{runId}-{attempt}; legacy test-results-{runId} only for attempt 1.
 * @param {any[]} artifacts
 * @param {number} runId
 * @param {number} attempt
 */
export function pickAttemptArtifact(artifacts, runId, attempt) {
  const exact = `${JUNIT_ARTIFACT_PREFIX}-${runId}-${attempt}`;
  const hit = artifacts.find((a) => !a.expired && a.name === exact);
  if (hit) return hit;
  if (attempt !== 1) return null;
  return (
    artifacts.find(
      (a) =>
        !a.expired &&
        (a.name === `${JUNIT_ARTIFACT_PREFIX}-${runId}` ||
          a.name === JUNIT_ARTIFACT_PREFIX ||
          a.name === "junit.xml"),
    ) || null
  );
}

/**
 * @param {{ owner: string, repo: string, runId: number, attempt: number, token: string, fetchImpl: typeof fetch }} args
 */
async function downloadAttemptLogsText({ owner, repo, runId, attempt, token, fetchImpl }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/attempts/${attempt}/logs`;
  const zipPath = await downloadToTemp(url, token, fetchImpl, "logs-");
  try {
    return extractTextFromZip(zipPath);
  } finally {
    await rm(path.dirname(zipPath), { recursive: true, force: true });
  }
}

/**
 * @param {string} url
 * @param {string} token
 * @param {typeof fetch} fetchImpl
 * @param {string} prefix
 */
async function downloadToTemp(url, token, fetchImpl, prefix) {
  const dir = await mkdtemp(path.join(ensureTestTmp(), prefix));
  const zipPath = path.join(dir, "download.zip");
  const res = await fetchImpl(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    redirect: "follow",
  });
  if (!res.ok) {
    throw new Error(`GET ${url} failed: ${res.status} ${await res.text()}`);
  }
  if (!res.body) throw new Error(`GET ${url} returned an empty body`);
  await pipeline(Readable.fromWeb(/** @type {any} */ (res.body)), createWriteStream(zipPath));
  return zipPath;
}

/** @param {string} zipPath */
function extractJunitFromZip(zipPath) {
  const listing = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" })
    .split(/\r?\n/)
    .filter(Boolean);
  const junit =
    listing.find((name) => /junit.*\.xml$/i.test(name)) || listing.find((n) => n.endsWith(".xml"));
  if (!junit) return null;
  return execFileSync("unzip", ["-p", zipPath, junit], { encoding: "utf8" });
}

/** @param {string} zipPath */
function extractTextFromZip(zipPath) {
  const listing = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" })
    .split(/\r?\n/)
    .filter(Boolean);
  const parts = [];
  for (const name of listing) {
    if (!/\.txt$/i.test(name)) continue;
    parts.push(execFileSync("unzip", ["-p", zipPath, name], { encoding: "utf8" }));
  }
  return parts.join("\n");
}

/**
 * @param {string | URL} url
 * @param {string} token
 * @param {typeof fetch} fetchImpl
 */
async function ghJson(url, token, fetchImpl) {
  const res = await fetchImpl(String(url), {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub API ${url} failed: ${res.status} ${await res.text()}`);
  }
  return res.json();
}

function parseArgs(argv) {
  /** @type {Record<string, string | boolean>} */
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (
      arg === "--fixture" ||
      arg === "--branch" ||
      arg === "--repo" ||
      arg === "--ledger" ||
      arg === "--token"
    ) {
      out[arg.slice(2)] = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      out.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return out;
}

function printHelp() {
  process.stdout.write(`Usage:
  node scripts/check-pr-failed-tests.mjs --fixture <dir>
  node scripts/check-pr-failed-tests.mjs --branch <head-branch> [--repo owner/name]

Env (CI): GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_HEAD_REF or GITHUB_REF_NAME,
  GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_PR_NUMBER, GITHUB_HEAD_REPOSITORY,
  PR_BODY (same as the PR description job — never interpolate the body into run:)
Ledger: ci/flake-ledger.json (override with --ledger)
`);
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    printHelp();
    return 0;
  }
  const ledgerPath = typeof args.ledger === "string" ? args.ledger : DEFAULT_LEDGER;
  const ledger = await loadLedgerFile(ledgerPath);
  const prBody = process.env.PR_BODY || "";

  /** @type {{
   *   failures: NamedFailure[],
   *   successes: GreenAttempt[],
   *   unnamed: UnnamedFailure[],
   *   prCommits: string[],
   *   prBody?: string,
   * }} */
  let collected;
  if (typeof args.fixture === "string") {
    collected = await failuresFromFixture(path.resolve(args.fixture));
  } else {
    const branch =
      (typeof args.branch === "string" && args.branch) ||
      process.env.GITHUB_HEAD_REF ||
      process.env.GITHUB_REF_NAME;
    if (!branch) throw new Error("Pass --branch or set GITHUB_HEAD_REF");
    const repoSlug = (typeof args.repo === "string" && args.repo) || process.env.GITHUB_REPOSITORY;
    if (!repoSlug || !repoSlug.includes("/")) {
      throw new Error("Pass --repo owner/name or set GITHUB_REPOSITORY");
    }
    const [owner, repo] = repoSlug.split("/");
    const token =
      (typeof args.token === "string" && args.token) ||
      process.env.GITHUB_TOKEN ||
      process.env.GH_TOKEN;
    if (!token) throw new Error("Set GITHUB_TOKEN (read access to actions)");
    collected = await failuresFromGithub({
      owner,
      repo,
      branch,
      token,
      currentRunId: process.env.GITHUB_RUN_ID || null,
      currentRunAttempt: process.env.GITHUB_RUN_ATTEMPT || null,
      prNumber: process.env.GITHUB_PR_NUMBER || null,
      headRepo: process.env.GITHUB_HEAD_REPOSITORY || null,
    });
  }

  const result = evaluatePrFailedTests({
    failures: collected.failures,
    successes: collected.successes,
    unnamed: collected.unnamed,
    ledger,
    prCommits: collected.prCommits || [],
    // Fixture manifest body wins for local proofs; CI uses PR_BODY env.
    prBody: collected.prBody != null && collected.prBody !== "" ? collected.prBody : prBody,
  });
  process.stdout.write(`${result.message}\n`);
  return result.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error.message || error);
      process.exitCode = 1;
    },
  );
}
