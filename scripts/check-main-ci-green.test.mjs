// Release must not proceed unless main CI completed successfully for HEAD.
// Proof: 490dd2e (in-progress) and fb4131a (cancelled) fail; a98cc57 (green) passes.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateMainCiGreen, evaluateFromFixture } from "./check-main-ci-green.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "scripts", "check-main-ci-green.mjs");
const fixtures = path.join(root, "src", "local", "fixtures", "main-ci-runs");

test("cancelled main CI for fb4131a fails the release check", async () => {
  const result = await evaluateFromFixture(path.join(fixtures, "fb4131a.json"));
  assert.equal(result.ok, false);
  assert.match(result.message, /cancelled/);
  assert.match(result.message, /48470747015/);
});

test("in-progress main CI for 490dd2e fails the release check", async () => {
  const result = await evaluateFromFixture(path.join(fixtures, "490dd2e.json"));
  assert.equal(result.ok, false);
  assert.match(result.message, /in_progress|in-progress|not completed successfully/i);
  assert.match(result.message, /48471109807/);
});

test("successful main CI for a98cc57 passes the release check", async () => {
  const result = await evaluateFromFixture(path.join(fixtures, "a98cc57.json"));
  assert.equal(result.ok, true, result.message);
  assert.match(result.message, /48467065538/);
});

test("skipped conclusion is not success", () => {
  const result = evaluateMainCiGreen([
    {
      id: 1,
      name: "CI",
      event: "push",
      head_sha: "abc",
      status: "completed",
      conclusion: "skipped",
      html_url: "https://github.com/saadiqhorton/first-steps-forward/actions/runs/1",
    },
  ]);
  assert.equal(result.ok, false);
  assert.match(result.message, /skipped/);
});

test("check-main-ci-green.mjs --fixture exits 1 for 490dd2e and 0 for a98cc57", () => {
  const bad = spawnSync(
    process.execPath,
    [script, "--fixture", path.join(fixtures, "490dd2e.json")],
    { encoding: "utf8", cwd: root },
  );
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /48471109807/);

  const good = spawnSync(
    process.execPath,
    [script, "--fixture", path.join(fixtures, "a98cc57.json")],
    { encoding: "utf8", cwd: root },
  );
  assert.equal(good.status, 0, good.stdout + good.stderr);
});
