// Fail a release unless the GitHub CI workflow for this exact HEAD commit on
// main completed with conclusion=success. Skipped, cancelled, in-progress,
// failure, or missing runs all count as failure.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import crossSpawn from "cross-spawn";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKFLOW_FILE = "ci.yml";
const RELEASE_REPOSITORY = "saadiqhorton/first-steps-forward";

function resolveGitHubToken() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token) return token;

  const result = crossSpawn.sync("gh", ["auth", "token", "--hostname", "github.com"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.status === 0 && result.stdout.trim()) return result.stdout.trim();
  throw new Error(
    "Set GITHUB_TOKEN or GH_TOKEN with read access to Actions, or run gh auth login.",
  );
}

/**
 * @typedef {{
 *   id: number,
 *   name?: string,
 *   path?: string,
 *   event: string,
 *   head_branch?: string,
 *   head_sha: string,
 *   status: string,
 *   conclusion: string | null,
 *   html_url: string,
 * }} WorkflowRun
 */

/**
 * @param {WorkflowRun[]} runs
 * @returns {{ ok: boolean, message: string, run?: WorkflowRun }}
 */
export function evaluateMainCiGreen(runs) {
  const pushRuns = runs.filter(
    (r) =>
      r.event === "push" &&
      (r.path === `.github/workflows/${WORKFLOW_FILE}` || r.name === "CI" || !r.path),
  );
  const success = pushRuns.find((r) => r.status === "completed" && r.conclusion === "success");
  if (success) {
    return {
      ok: true,
      message: `Main CI is green for this commit: ${success.html_url}`,
      run: success,
    };
  }
  if (!pushRuns.length) {
    return {
      ok: false,
      message:
        "No completed successful main CI (push) run for this commit. " +
        "Wait for CI on main, or cut the release from a commit that already passed.",
    };
  }
  const lines = [
    "Main CI has not completed successfully for this commit (skipped, cancelled, in-progress, or failed counts as failure):",
  ];
  for (const r of pushRuns) {
    lines.push(`  - status=${r.status} conclusion=${r.conclusion ?? "null"} ${r.html_url}`);
  }
  return { ok: false, message: lines.join("\n"), run: pushRuns[0] };
}

/**
 * @param {string} fixturePath path to a recorded { sha, workflow_runs } JSON file
 */
export async function evaluateFromFixture(fixturePath) {
  const data = JSON.parse(await readFile(fixturePath, "utf8"));
  return {
    sha: data.sha,
    ...evaluateMainCiGreen(data.workflow_runs || []),
  };
}

/**
 * @param {{
 *   owner: string,
 *   repo: string,
 *   sha: string,
 *   token: string,
 *   fetchImpl?: typeof fetch,
 * }} opts
 */
export async function fetchRunsForSha({ owner, repo, sha, token, fetchImpl = fetch }) {
  const url = new URL(
    `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${WORKFLOW_FILE}/runs`,
  );
  url.searchParams.set("head_sha", sha);
  url.searchParams.set("branch", "main");
  url.searchParams.set("event", "push");
  url.searchParams.set("per_page", "100");
  const res = await fetchImpl(String(url), {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub API ${url} failed: ${res.status}`);
  }
  const data = await res.json();
  const runs = /** @type {WorkflowRun[]} */ (data.workflow_runs || []);
  return runs.filter((run) => run.head_sha === sha && run.head_branch === "main");
}

/** @param {string} [cwd] */
export function resolveHeadSha(cwd = REPO_ROOT) {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
  }).trim();
}

function parseArgs(argv) {
  /** @type {Record<string, string | boolean>} */
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--fixture" || arg === "--sha" || arg === "--repo" || arg === "--token") {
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
  node scripts/check-main-ci-green.mjs
  node scripts/check-main-ci-green.mjs --sha <commit>
  node scripts/check-main-ci-green.mjs --fixture <recorded-runs.json>

Auth: GITHUB_TOKEN, GH_TOKEN, then gh auth token --hostname github.com
Env: GITHUB_REPOSITORY (owner/name)
`);
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    printHelp();
    return 0;
  }
  if (typeof args.fixture === "string") {
    const result = await evaluateFromFixture(path.resolve(args.fixture));
    process.stdout.write(`${result.message}\n`);
    return result.ok ? 0 : 1;
  }

  const sha = (typeof args.sha === "string" && args.sha) || resolveHeadSha();
  const result = await checkMainCiGreen(sha, {
    repoSlug: typeof args.repo === "string" ? args.repo : process.env.GITHUB_REPOSITORY,
    token: typeof args.token === "string" ? args.token : undefined,
  });
  return result.ok ? 0 : 1;
}

export async function checkMainCiGreen(
  sha,
  { repoSlug = RELEASE_REPOSITORY, token, fetchImpl = fetch } = {},
) {
  if (!repoSlug || !repoSlug.includes("/")) {
    throw new Error("Pass --repo owner/name or set GITHUB_REPOSITORY");
  }
  const [owner, repo] = repoSlug.split("/");
  token ||= resolveGitHubToken();

  const redact = (message) => message.replaceAll(token, "[redacted]");
  try {
    const runs = await fetchRunsForSha({ owner, repo, sha, token, fetchImpl });
    const result = evaluateMainCiGreen(runs);
    result.message = redact(result.message);
    process.stdout.write(redact(`HEAD ${sha}\n${result.message}\n`));
    return result;
  } catch (error) {
    throw new Error(redact(String(error?.message ?? error)));
  }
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
