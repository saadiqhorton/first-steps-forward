// Fail a PR when earlier completed CI runs on its head branch had test failures
// that are not covered by a non-expired entry in ci/flake-ledger.json. Expired
// ledger entries always fail. Prefer JUnit artifacts from the Full suite job;
// fall back to scraping node --test spec logs when an older run has no artifact.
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
  return line.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+/, "");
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

/**
 * @param {{ test: string, runUrl: string, runId: number }[]} failures
 * @param {LedgerEntry[]} ledger
 * @param {Date} [now]
 */
export function uncoveredFailures(failures, ledger, now = new Date()) {
  const covered = new Set(ledger.filter((e) => !isExpired(e.expires, now)).map((e) => e.test));
  return failures.filter((f) => !covered.has(f.test));
}

/**
 * @param {{
 *   uncovered: { test: string, runUrl: string, runId: number }[],
 *   expired: LedgerEntry[],
 * }} report
 */
export function formatFailureReport({ uncovered, expired }) {
  const lines = [];
  if (expired.length) {
    lines.push("Expired flake-ledger entries (remove or renew with a new issue):");
    for (const e of expired) {
      lines.push(`  - ${e.test} expired ${e.expires} (${e.issue})`);
    }
  }
  if (uncovered.length) {
    lines.push(
      "Earlier CI runs on this PR branch failed tests that are not in ci/flake-ledger.json:",
    );
    for (const f of uncovered) {
      lines.push(`  - ${f.test}`);
      lines.push(`    run: ${f.runUrl}`);
    }
    lines.push(
      "Add a ledger entry (test, reason, expires YYYY-MM-DD, issue URL) or fix the flake.",
    );
  }
  return lines.join("\n");
}

/**
 * @param {{
 *   failures: { test: string, runUrl: string, runId: number }[],
 *   ledger: LedgerEntry[],
 *   now?: Date,
 * }} args
 */
export function evaluatePrFailedTests({ failures, ledger, now = new Date() }) {
  const expired = expiredEntries(ledger, now);
  const uncovered = uncoveredFailures(failures, ledger, now);
  const ok = expired.length === 0 && uncovered.length === 0;
  return {
    ok,
    expired,
    uncovered,
    message: ok
      ? "No unledgered earlier test failures; flake ledger entries are current."
      : formatFailureReport({ uncovered, expired }),
  };
}

/** @param {string} ledgerPath */
export async function loadLedgerFile(ledgerPath = DEFAULT_LEDGER) {
  return normalizeLedger(JSON.parse(await readFile(ledgerPath, "utf8")));
}

/**
 * @param {string} fixtureDir
 * @returns {Promise<{ test: string, runUrl: string, runId: number }[]>}
 */
export async function failuresFromFixture(fixtureDir) {
  const manifest = JSON.parse(await readFile(path.join(fixtureDir, "manifest.json"), "utf8"));
  /** @type {{ test: string, runUrl: string, runId: number }[]} */
  const out = [];
  for (const run of manifest.runs || []) {
    if (run.status !== "completed" || run.conclusion !== "failure") continue;
    if (manifest.currentRunId != null && Number(run.id) === Number(manifest.currentRunId)) continue;
    let names = [];
    if (run.junit) {
      const xml = await readFile(path.join(fixtureDir, run.junit), "utf8");
      names = parseJUnitFailures(xml);
    } else if (run.log) {
      const log = await readFile(path.join(fixtureDir, run.log), "utf8");
      names = parseSpecLogFailures(log);
    }
    for (const test of names) {
      out.push({ test, runUrl: run.html_url, runId: Number(run.id) });
    }
  }
  return dedupeFailures(out);
}

/** @param {{ test: string, runUrl: string, runId: number }[]} rows */
function dedupeFailures(rows) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const key = `${row.test}\0${row.runId}`;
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
 *   fetchImpl?: typeof fetch,
 * }} opts
 */
export async function failuresFromGithub({
  owner,
  repo,
  branch,
  token,
  currentRunId = null,
  fetchImpl = fetch,
}) {
  const runs = await listCompletedRuns({
    owner,
    repo,
    branch,
    token,
    fetchImpl,
  });
  /** @type {{ test: string, runUrl: string, runId: number }[]} */
  const out = [];
  for (const run of runs) {
    if (currentRunId != null && Number(run.id) === Number(currentRunId)) continue;
    if (run.conclusion !== "failure") continue;
    const names = await failedTestsForRun({
      owner,
      repo,
      run,
      token,
      fetchImpl,
    });
    for (const test of names) {
      out.push({ test, runUrl: run.html_url, runId: Number(run.id) });
    }
  }
  return dedupeFailures(out);
}

/**
 * @param {{ owner: string, repo: string, branch: string, token: string, fetchImpl: typeof fetch }} args
 */
async function listCompletedRuns({ owner, repo, branch, token, fetchImpl }) {
  /** @type {any[]} */
  const all = [];
  let page = 1;
  for (;;) {
    const url = new URL(`https://api.github.com/repos/${owner}/${repo}/actions/runs`);
    url.searchParams.set("branch", branch);
    url.searchParams.set("event", "pull_request");
    url.searchParams.set("status", "completed");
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
  return all;
}

/**
 * @param {{ owner: string, repo: string, run: any, token: string, fetchImpl: typeof fetch }} args
 */
async function failedTestsForRun({ owner, repo, run, token, fetchImpl }) {
  const fromArtifact = await failedTestsFromArtifact({
    owner,
    repo,
    runId: run.id,
    token,
    fetchImpl,
  });
  if (fromArtifact.length) return fromArtifact;
  const logText = await downloadRunLogsText({
    owner,
    repo,
    runId: run.id,
    token,
    fetchImpl,
  });
  return parseSpecLogFailures(logText);
}

/**
 * @param {{ owner: string, repo: string, runId: number, token: string, fetchImpl: typeof fetch }} args
 */
async function failedTestsFromArtifact({ owner, repo, runId, token, fetchImpl }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/artifacts?per_page=100`;
  const data = await ghJson(url, token, fetchImpl);
  const artifact = (data.artifacts || []).find(
    (a) =>
      !a.expired &&
      (a.name === JUNIT_ARTIFACT_PREFIX ||
        a.name.startsWith(`${JUNIT_ARTIFACT_PREFIX}-`) ||
        a.name === "junit.xml"),
  );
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
 * @param {{ owner: string, repo: string, runId: number, token: string, fetchImpl: typeof fetch }} args
 */
async function downloadRunLogsText({ owner, repo, runId, token, fetchImpl }) {
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/logs`;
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

Env (CI): GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_HEAD_REF or GITHUB_REF_NAME, GITHUB_RUN_ID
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

  let failures;
  if (typeof args.fixture === "string") {
    failures = await failuresFromFixture(path.resolve(args.fixture));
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
    failures = await failuresFromGithub({
      owner,
      repo,
      branch,
      token,
      currentRunId: process.env.GITHUB_RUN_ID || null,
    });
  }

  const result = evaluatePrFailedTests({ failures, ledger });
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
