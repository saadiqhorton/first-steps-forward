import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import crossSpawn from "cross-spawn";
import { checkMainCiGreen } from "./check-main-ci-green.mjs";
import { stagedManifest } from "./package.mjs";
import { releaseTarball, tarballDigest } from "./release-artifact.mjs";
import { publishTarball, release } from "./release.mjs";
import { ensureTestTmp } from "./run-tests.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixtures = path.join(root, "src", "local", "fixtures", "main-ci-runs");

test("the packed tarball is named the way npm pack names the staged package", () => {
  const { name } = stagedManifest({ version: "1.2.3" }, {}, {});
  const npmName = `${name.replace(/^@/, "").replace("/", "-")}-1.2.3.tgz`;
  assert.equal(path.basename(releaseTarball("/repo", "1.2.3")), npmName);
});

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
  assert.match(result.stderr, /Publish FSF with npm run release from the repository root/);
});

function setTokenEnv(t, name, value) {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

for (const [github, gh, expected, ghHost] of [
  [undefined, undefined, "fixture-cli-credential"],
  ["fixture-github-credential", "fixture-gh-credential", "fixture-github-credential"],
  [undefined, "fixture-gh-credential", "fixture-gh-credential"],
  [undefined, undefined, "fixture-cli-credential", "ghe.example.invalid"],
]) {
  const source = github ? "GITHUB_TOKEN" : gh ? "GH_TOKEN" : "gh auth token";
  const name = ghHost
    ? "CI check uses the github.com CLI credential when GH_HOST points to Enterprise"
    : `CI check uses ${source} in credential priority order`;
  test(name, async (t) => {
    setTokenEnv(t, "GITHUB_TOKEN", github);
    setTokenEnv(t, "GH_TOKEN", gh);
    setTokenEnv(t, "GH_HOST", ghHost);
    const spawn = t.mock.method(crossSpawn, "sync", (command, args, options) => {
      assert.equal(command, "gh");
      assert.deepEqual(args, ["auth", "token", "--hostname", "github.com"]);
      assert.deepEqual(options.stdio, ["ignore", "pipe", "ignore"]);
      return { status: 0, stdout: "fixture-cli-credential\n" };
    });
    const data = JSON.parse(await readFile(path.join(fixtures, "a98cc57.json"), "utf8"));
    const output = t.mock.method(process.stdout, "write", () => true);
    try {
      const result = await checkMainCiGreen(data.sha, {
        fetchImpl: async (url, options) => {
          assert.match(url, /\/repos\/saadiqhorton\/first-steps-forward\//);
          assert.equal(options.headers.Authorization, `Bearer ${expected}`);
          return Response.json({
            workflow_runs: data.workflow_runs.map((run) => ({
              ...run,
              html_url: `${run.html_url}/${expected}`,
            })),
          });
        },
      });
      assert.equal(result.ok, true);
      assert.equal(result.message.includes(expected), false);
      assert.equal(output.mock.callCount(), 1);
      assert.equal(output.mock.calls[0].arguments[0].includes(expected), false);
      assert.equal(spawn.mock.callCount(), github || gh ? 0 : 1);
    } finally {
      output.mock.restore();
    }
  });
}

test("CI check explains missing credentials without exposing gh output", async (t) => {
  setTokenEnv(t, "GITHUB_TOKEN", undefined);
  setTokenEnv(t, "GH_TOKEN", undefined);
  t.mock.method(crossSpawn, "sync", () => ({
    status: 1,
    stdout: "fixture-cli-credential",
    error: new Error("fixture-cli-credential"),
  }));
  const fetchImpl = t.mock.fn();
  await assert.rejects(checkMainCiGreen("abc", { fetchImpl }), (error) => {
    assert.match(error.message, /GITHUB_TOKEN.*GH_TOKEN.*gh auth login/);
    assert.equal(error.message.includes("fixture-cli-credential"), false);
    return true;
  });
  assert.equal(fetchImpl.mock.callCount(), 0);
});

test("CI check keeps the token out of API failure diagnostics", async () => {
  const token = "fixture-api-credential";
  for (const fetchImpl of [
    async () => new Response(token, { status: 401 }),
    async () => {
      throw new Error(`Connection failed for ${token}`);
    },
  ]) {
    await assert.rejects(checkMainCiGreen("abc", { token, fetchImpl }), (error) => {
      assert.match(error.message, /401|Connection failed/);
      assert.equal(error.message.includes(token), false);
      return true;
    });
  }
});

for (const code of ["E403", "ENEEDAUTH", "E401"]) {
  test(`release reports npm ${code} after both checks pass`, async (t) => {
    const { run, publish, tarball } = await stagedRelease(t, "a98cc57");
    const token = "fixture-npm-credential";
    setTokenEnv(t, "NPM_TOKEN", token);
    const stderr = `npm error code ${code}\nnpm error ${token}\n`;
    const spawn = t.mock.method(crossSpawn, "sync", (command, args, options) => {
      assert.equal(command, "npm");
      assert.equal(args[0], "publish");
      assert.deepEqual(args.slice(2), ["--access", "public", "--ignore-scripts"]);
      assert.equal(path.basename(args[1]), path.basename(tarball));
      assert.notEqual(args[1], tarball);
      assert.deepEqual(options.stdio, ["inherit", "inherit", "pipe"]);
      return { status: 1, stderr };
    });
    publish.mock.mockImplementation((verified) => publishTarball(path.dirname(tarball), verified));
    const output = t.mock.method(process.stderr, "write", () => true);
    try {
      await assert.rejects(run, {
        message:
          code === "E403"
            ? "CI and tarball checks passed. npm publish failed."
            : "CI and tarball checks passed. npm publish failed. Log in to npm with npm login or use an authenticated npm userconfig.",
      });
      assert.equal(spawn.mock.callCount(), 1);
      assert.equal(spawn.mock.calls[0].arguments[1][1], publish.mock.calls[0].arguments[0]);
      assert.equal(output.mock.callCount(), 1);
      assert.equal(output.mock.calls[0].arguments[0], stderr.replace(token, "[redacted]"));
    } finally {
      output.mock.restore();
    }
  });
}
