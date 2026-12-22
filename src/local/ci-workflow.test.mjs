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

test("release.yml publishes npm through trusted publishing before the GitHub Release", () => {
  const workflows = path.join(root, ".github", "workflows");
  // The npm trusted-publisher config names the workflow file; a rename silently breaks publishing.
  assert.ok(existsSync(path.join(workflows, "release.yml")));
  assert.equal(existsSync(path.join(workflows, "desktop-release.yml")), false);
  const workflow = readFileSync(path.join(workflows, "release.yml"), "utf8");
  const job = (name) => {
    const match = workflow.match(new RegExp(`^  ${name}:\\n((?:(?:    .*)?\\n)+)`, "m"));
    assert.ok(match, `job ${name}`);
    return match[0];
  };
  const npm = job("npm");
  assert.match(npm, /if:\s*github\.event_name == 'push'/, "skipped on workflow_dispatch");
  assert.match(npm, /id-token:\s*write/);
  assert.match(npm, /registry-url:\s*https:\/\/registry\.npmjs\.org/);
  assert.match(npm, /v\$version" != "\$TAG"/, "tag must match the root version");
  assert.match(npm, /11\.5\.1/, "npm must support trusted publishing");
  assert.match(
    npm,
    /GITHUB_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/,
    "main-CI-green check needs it",
  );
  assert.ok(
    npm.indexOf("run: npm run package") < npm.indexOf("run: npm run release"),
    "package, then release",
  );
  // Idempotent: a version already on npm (hand publish, re-run) skips package and publish.
  assert.ok(
    npm.indexOf("npm view") !== -1 && npm.indexOf("npm view") < npm.indexOf("run: npm run package"),
    "check npm for the version before packaging",
  );
  assert.match(npm, /npm view "@dezignerdrugz\/first-steps-forward@\$version" version/);
  assert.match(npm, /E404/, "only a 404 means not published; other npm failures fail the job");
  for (const script of ["package", "release"]) {
    assert.match(
      npm,
      new RegExp(
        `if: steps\\.published\\.outputs\\.exists != 'true'\\n\\s+run: npm run ${script}\\b`,
      ),
      `npm run ${script} only when the version is not on npm`,
    );
  }
  assert.doesNotMatch(npm, /NODE_AUTH_TOKEN|NPM_TOKEN|secrets\./, "no npm write token");
  assert.doesNotMatch(npm, /npm publish/, "publish goes through npm run release");
  assert.doesNotMatch(workflow.replace(npm, ""), /id-token:\s*write/, "only the npm job gets OIDC");
  // Desktop users must not be told about a version that npm cannot install.
  const release = job("release");
  assert.match(release, /needs:\s*\[build, npm\]/);
  assert.match(release, /needs\.npm\.result/);
  assert.match(release, /!cancelled\(\)/);
  assert.match(release, /contents:\s*write/);
  assert.doesNotMatch(
    workflow.replace(release, ""),
    /contents:\s*write/,
    "write only on the release job",
  );
});
