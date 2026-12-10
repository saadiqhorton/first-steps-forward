import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import crossSpawn from "cross-spawn";
import { checkMainCiGreen } from "./check-main-ci-green.mjs";
import { releaseTarball, tarballDigest } from "./release-artifact.mjs";
import { release } from "./release.mjs";
import { ensureTestTmp } from "./run-tests.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixtures = path.join(root, "src", "local", "fixtures", "main-ci-runs");

async function scratchDir(t) {
  const dir = await mkdtemp(path.join(process.env.TMPDIR || ensureTestTmp(), "release-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function stagedRelease(t, fixture, { changeRuns = (runs) => runs, sourceSha } = {}) {
  const cwd = await scratchDir(t);
  const data = JSON.parse(await readFile(path.join(fixtures, `${fixture}.json`), "utf8"));
  const version = "0.1.28";
  const tarball = releaseTarball(cwd, version);
  await mkdir(path.dirname(tarball));
  await writeFile(path.join(cwd, "package.json"), JSON.stringify({ version }));
  await writeFile(tarball, "package bytes");
  await writeFile(
    `${tarball}.json`,
    JSON.stringify({ sha: sourceSha ?? data.sha, sha256: await tarballDigest(tarball) }),
  );
  const publish = t.mock.fn();
  const run = () =>
    release({
      cwd,
      sha: data.sha,
      publish,
      checkCi: (sha) =>
        checkMainCiGreen(sha, {
          repoSlug: "example/repo",
          token: "unused",
          fetchImpl: async (url) => {
            const query = new URL(url);
            assert.match(query.pathname, /\/actions\/workflows\/ci\.yml\/runs$/);
            assert.equal(query.searchParams.get("head_sha"), data.sha);
            assert.equal(query.searchParams.get("branch"), "main");
            assert.equal(query.searchParams.get("event"), "push");
            return Response.json({ workflow_runs: changeRuns(data.workflow_runs) });
          },
        }),
    });
  return { run, publish, tarball };
}

test("release refuses a tarball built from a different commit", async (t) => {
  const { run, publish } = await stagedRelease(t, "a98cc57", {
    sourceSha: "490dd2e",
  });
  await assert.rejects(run, /tarball was built from a different commit/);
  assert.equal(publish.mock.callCount(), 0);
});

test("release refuses a tarball replaced after packaging", async (t) => {
  const { run, publish, tarball } = await stagedRelease(t, "a98cc57");
  await writeFile(tarball, "different package bytes");
  await assert.rejects(run, /tarball digest does not match/);
  assert.equal(publish.mock.callCount(), 0);
});

for (const [status, fixture] of [
  ["in-progress", "490dd2e"],
  ["cancelled", "fb4131a"],
  ["failed", "a98cc57"],
]) {
  test(`release refuses ${status} main CI (${fixture} fixture)`, async (t) => {
    const { run, publish } = await stagedRelease(t, fixture, {
      changeRuns: (runs) =>
        status === "failed" ? runs.map((run) => ({ ...run, conclusion: "failure" })) : runs,
    });
    await assert.rejects(run, /main-ci-green:check failed/);
    assert.equal(publish.mock.callCount(), 0);
  });
}

test("release refuses green CI for a different commit or branch", async (t) => {
  const { run, publish } = await stagedRelease(t, "a98cc57", {
    changeRuns: (runs) =>
      runs.flatMap((run) => [
        { ...run, head_sha: "490dd2e" },
        { ...run, head_branch: "release-branch" },
      ]),
  });
  await assert.rejects(run, /main-ci-green:check failed/);
  assert.equal(publish.mock.callCount(), 0);
});

test("release passes the matching tarball to publish after green main CI", async (t) => {
  const { run, publish, tarball } = await stagedRelease(t, "a98cc57");
  publish.mock.mockImplementation(async (verified) => {
    assert.equal(path.basename(verified), path.basename(tarball));
    assert.equal(await readFile(verified, "utf8"), "package bytes");
  });
  await run();
  assert.equal(publish.mock.callCount(), 1);
});

test("direct root publish exits 1 and points to npm run release", async (t) => {
  const cwd = await scratchDir(t);
  await mkdir(path.join(cwd, "scripts"));
  await copyFile(path.join(root, "package.json"), path.join(cwd, "package.json"));
  const guard = path.join("scripts", "refuse-root-publish.mjs");
  await copyFile(path.join(root, guard), path.join(cwd, guard));
  const result = crossSpawn.sync(
    "npm",
    [
      "publish",
      "--dry-run",
      "--offline",
      "--ignore-scripts=false",
      "--userconfig",
      path.join(cwd, "user.npmrc"),
      "--globalconfig",
      path.join(cwd, "global.npmrc"),
      "--cache",
      path.join(cwd, "npm-cache"),
    ],
    { cwd, encoding: "utf8", env: { ...process.env, HOME: cwd, USERPROFILE: cwd } },
  );
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /Publish ADE with npm run release from the repository root/);
});
