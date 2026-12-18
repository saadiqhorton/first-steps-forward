// The GitHub Actions suite must stay the same commands AGENTS.md requires before "done".
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CONTRACT = [
  "npm run typecheck",
  "npm run lint",
  "npm run build",
  "npm run token-audit",
  "npm run leftover-names:check",
  "npm test",
  "npm run desktop:check",
  "npm run self-update-handoff:check",
];

test("ci.yml and AGENTS.md both list the full local contract", () => {
  const workflow = readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8");
  const agents = readFileSync(path.join(root, "AGENTS.md"), "utf8");
  for (const command of CONTRACT) {
    assert.match(workflow, new RegExp(command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(agents, new RegExp(command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /types:\s*\[opened,\s*edited,\s*synchronize,\s*reopened\]/);
  assert.match(workflow, /branches:\s*\[main\]/);
  assert.match(workflow, /contents:\s*read/);
  // cancel-in-progress only for pull_request — never for push to main.
  assert.match(
    workflow,
    /cancel-in-progress:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}/,
  );
  assert.doesNotMatch(workflow, /cancel-in-progress:\s*true\b/);
  // Concise PR body: separate job, body only via PR_BODY env (never ${{ …body }} in run:).
  assert.match(workflow, /name:\s*PR description/);
  assert.match(workflow, /PR_BODY:\s*\$\{\{\s*github\.event\.pull_request\.body\s*\}\}/);
  assert.match(workflow, /\.agents\/skills\/concise-pr-description\/scripts\/check-pr-body\.sh/);
  assert.match(workflow, /concise-pr-description: no-evidence/);
  assert.match(workflow, /concise-pr-description: kind=/);
  // Body reaches checkers only via "$PR_BODY" / a temp file — never an
  // Actions `${{ github.event.pull_request.body }}` expression inside `run:`.
  assert.match(workflow, /printf '%s\\n' "\$\{PR_BODY\}"/);
  assert.doesNotMatch(workflow, /^[ \t]*run:[^\n]*\$\{\{\s*github\.event\.pull_request\.body/m);
  for (const block of workflow.matchAll(/^[ \t]*run:\s*\|\s*\n((?:[ \t]+.+\n)*)/gm)) {
    assert.doesNotMatch(
      block[1],
      /\$\{\{\s*github\.event\.pull_request\.body/,
      "PR body must not be interpolated inside a multiline run: block",
    );
  }
  // Earlier PR failures: actions:read + pull-requests:read + pr-failed-tests:check;
  // PR_BODY env for earlier-failure-fixed markers (never body interpolation in run:).
  assert.match(workflow, /name:\s*Earlier PR failures/);
  // Leftover old names: the rename's own gate, separate job, PRs and main.
  assert.match(workflow, /name:\s*Leftover names/);
  assert.match(workflow, /npm run leftover-names:check/);
  assert.match(workflow, /actions:\s*read/);
  assert.match(workflow, /pull-requests:\s*read/);
  assert.match(workflow, /npm run pr-failed-tests:check/);
  assert.match(workflow, /GITHUB_RUN_ATTEMPT:\s*\$\{\{\s*github\.run_attempt\s*\}\}/);
  assert.match(workflow, /GITHUB_PR_NUMBER:\s*\$\{\{\s*github\.event\.pull_request\.number\s*\}\}/);
  assert.match(
    workflow,
    /GITHUB_HEAD_REPOSITORY:\s*\$\{\{\s*github\.event\.pull_request\.head\.repo\.full_name\s*\}\}/,
  );
  assert.match(
    workflow,
    /pr-failed-tests:[\s\S]*?PR_BODY:\s*\$\{\{\s*github\.event\.pull_request\.body\s*\}\}/,
  );
  assert.match(workflow, /earlier-failure-fixed/);
  assert.match(workflow, /FSF_JUNIT_OUT:/);
  assert.match(workflow, /upload-artifact@/);
  assert.match(
    workflow,
    /test-results-\$\{\{\s*github\.run_id\s*\}\}-\$\{\{\s*github\.run_attempt\s*\}\}/,
  );
  // Default Actions workspace is too long for Chromium's 107-byte socket.
  assert.match(workflow, /REPO: \/home\/runner\/s/);
  assert.match(workflow, /Move checkout to a short path/);
  assert.match(workflow, /FSF_REQUIRE_BROWSER: "1"/);
  assert.match(workflow, /FSF_TEST_CHROMIUM=\$chrome/);
  assert.match(workflow, /actions\/setup-java@/);
  assert.match(workflow, /java-version:\s*["']?21/);
  assert.doesNotMatch(workflow, /\b3100\b/);
  assert.doesNotMatch(workflow, /~\/\.fsf/);
  assert.doesNotMatch(workflow, /push --force/);
});

test("CI Chromium is present when FSF_REQUIRE_BROWSER=1", () => {
  if (process.env.FSF_REQUIRE_BROWSER !== "1") return;
  const chrome = process.env.FSF_TEST_CHROMIUM;
  assert.ok(chrome, "FSF_TEST_CHROMIUM must be set when FSF_REQUIRE_BROWSER=1");
  assert.equal(existsSync(chrome), true, `Chromium missing at ${chrome}`);
});
