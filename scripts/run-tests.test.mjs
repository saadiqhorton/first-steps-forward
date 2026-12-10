import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  artifactsDir,
  ensureTestTmp,
  runTests,
  socketPathFits,
  sweepStale,
  testArgv,
  testTmpRoot,
  tmpEnv,
} from "./run-tests.mjs";

// Regression: test runs filled the user's /tmp until every shell command failed with EDQUOT.

test("npm test keeps its temp dir inside the project, not the system /tmp", () => {
  assert.equal(testTmpRoot("/repo"), path.join("/repo", "test-tmp"));
  assert.equal(testTmpRoot(), path.join(process.cwd(), "test-tmp"));
  assert.equal(ensureTestTmp(), testTmpRoot());
  assert.ok(existsSync(ensureTestTmp()));
  const prev = process.env.ADE_TRACE_ARTIFACTS;
  delete process.env.ADE_TRACE_ARTIFACTS;
  try {
    assert.equal(artifactsDir("/repo"), path.join("/repo", "test-tmp", "trace-shots"));
    process.env.ADE_TRACE_ARTIFACTS = "/custom/shots";
    assert.equal(artifactsDir("/repo"), "/custom/shots");
  } finally {
    if (prev === undefined) delete process.env.ADE_TRACE_ARTIFACTS;
    else process.env.ADE_TRACE_ARTIFACTS = prev;
  }
  const env = tmpEnv({ KEEP: "1" }, "/x");
  assert.deepEqual(env, {
    KEEP: "1",
    TMPDIR: "/x",
    TMP: "/x",
    TEMP: "/x",
    GIT_CEILING_DIRECTORIES: "/x",
  });
});

test("this run's temp dir is the runner's per-run folder", (t) => {
  if (!process.env.TMPDIR?.startsWith(testTmpRoot() + path.sep)) {
    t.skip("started with node --test directly, not npm test");
    return;
  }
  assert.equal(os.tmpdir(), process.env.TMPDIR);
});

test("a run deletes its temp folder, including what tests leave behind", async () => {
  const root = mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "runner-root-"));
  try {
    const fixture = path.join(root, "leaky.test.mjs");
    writeFileSync(
      fixture,
      `import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
test("leaks", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "leak-"));
  if (!dir.includes("runner-root-")) throw new Error(dir);
  writeFileSync(path.join(dir, "f"), "x");
});\n`,
    );
    const store = path.join(root, "store");
    const code = await runTests([fixture], {
      root: store,
      stdio: "ignore",
      // Nested under this run's folder the path is long; no browser starts here.
      fits: () => true,
    });
    assert.equal(code, 0);
    assert.deepEqual(readdirSync(store), ["package.json"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("stale run folders from crashed runs are swept; recent ones are kept", () => {
  const root = mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "sweep-"));
  try {
    const old = path.join(root, "aB3old");
    const fresh = path.join(root, "aB3new");
    mkdirSync(old);
    mkdirSync(fresh);
    const day = Date.now() / 1000 - 86_400;
    utimesSync(old, day, day);
    const logs = path.join(root, "logs");
    mkdirSync(logs);
    utimesSync(logs, day, day);
    sweepStale(root);
    assert.equal(existsSync(old), false);
    assert.equal(existsSync(logs), true, "only run folders are swept");
    assert.equal(existsSync(fresh), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Regression: a 109-byte socket path made Chromium abort and browser tests hang for 30 minutes.
test("this checkout's run folders leave room for Chromium's singleton socket", () => {
  assert.equal(socketPathFits(path.join(testTmpRoot(), "aB3xYz")), true);
  assert.equal(socketPathFits("/" + "x".repeat(70)), false);
});

test("ADE_JUNIT_OUT adds a junit reporter destination beside spec", () => {
  const out = path.join(testTmpRoot(), "ci-artifacts", "junit.xml");
  const argv = testArgv(["scripts/name-after-what.test.mjs"], out);
  assert.deepEqual(argv.slice(0, 5), [
    "--test",
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    "--test-reporter=junit",
    `--test-reporter-destination=${out}`,
  ]);
  assert.deepEqual(testArgv(["a.test.mjs"], null), ["--test", "a.test.mjs"]);
});

test("agent-trace scripts keep HOME, fixtures, and screenshots inside the repo", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repo = path.dirname(here);
  for (const rel of [
    "scripts/stress-traces.mjs",
    "scripts/playwright-traces.mjs",
    "src/components/ade/agent-traces.integration.test.mjs",
  ]) {
    const text = readFileSync(path.join(repo, rel), "utf8");
    assert.equal(text.includes("os.tmpdir()"), false, `${rel} uses os.tmpdir()`);
    assert.equal(text.includes("/opt/"), false, `${rel} hardcodes a /opt path`);
  }
});
