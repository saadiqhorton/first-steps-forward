import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureTestTmp } from "../../scripts/run-tests.mjs";

// The `fsf` command itself: nothing else imports bin/fsf.mjs, so a syntax error there would
// otherwise only show up when someone runs the published package.
const bin = fileURLToPath(new URL("../../bin/fsf.mjs", import.meta.url));
const fsf = (...args) => spawnSync(process.execPath, [bin, ...args], { encoding: "utf8" });

test("fsf --help prints the usage, with 3100 as the default port", () => {
  const res = fsf("--help");
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^Usage: fsf /);
  assert.match(res.stdout, /--remote/);
  assert.match(res.stdout, /default 3100/);
  for (const part of [
    "fsf doctor",
    "fsf browser-setup",
    "fsf password [--off]",
    "fsf update [--check]",
    "--open",
    "--stock",
  ])
    assert.ok(res.stdout.includes(part), part);
  assert.match(res.stdout, /pairs FSF Desktop[^]*fsf --remote/);
});

test("fsf refuses unknown commands, --remote with --host, and --check outside update", () => {
  assert.equal(fsf("nonsense").status, 1);
  const both = fsf("--remote", "--host", "0.0.0.0");
  assert.equal(both.status, 1);
  assert.match(both.stderr, /either --remote or --host/);
  const stray = fsf("doctor", "--check");
  assert.equal(stray.status, 1);
  assert.match(stray.stderr, /--check belongs to `fsf update`/);
});

/** A throwaway HOME and folders under this repo's gitignored test-tmp/, never the real home. */
const scratch = (prefix) => {
  const dir = mkdtempSync(path.join(ensureTestTmp(), `fsf-cli-${prefix}-`));
  test.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** An FSF installed in a project, so the CLI sees a `project` install it could update. */
const projectInstall = (dir, version = "0.1.31") => {
  const project = path.join(dir, "project");
  const root = path.join(project, "node_modules", "@dezignerdrugz", "first-steps-forward");
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(project, "package.json"),
    JSON.stringify({ dependencies: { "@dezignerdrugz/first-steps-forward": "^0.1.31" } }),
  );
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "@dezignerdrugz/first-steps-forward", version }),
  );
  return { project, root };
};

/** Run the CLI without blocking this process: the fake servers below answer on its event loop. */
const runCli = (args, env) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });

const listen = async (handler) => {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  test.after(() => server.close());
  return { server, port: server.address().port };
};

test("fsf update --check reports the newer version from the registry and writes nothing", async () => {
  const dir = scratch("check");
  const home = path.join(dir, "home");
  mkdirSync(home, { recursive: true });
  const { root } = projectInstall(dir);
  const asked = [];
  const { port } = await listen((req, res) => {
    // Only the encoded package endpoint is part of the CLI's registry contract. A GET /
    // can be an unrelated local probe against this ephemeral test server during the full suite.
    if ((req.url ?? "") !== "/") asked.push(req.url ?? "");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ name: "@dezignerdrugz/first-steps-forward", version: "0.2.0" }));
  });
  const res = await runCli(["update", "--check"], {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    // Never probe the developer's own FSF on 3100.
    PORT: "0",
    FSF_STOCK_ROOT: root,
    FSF_UPDATE_REGISTRY: `http://127.0.0.1:${port}`,
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stdout, /FSF 0\.1\.31 \(installed in a project\)\./);
  assert.match(res.stdout, /A newer version is available: 0\.2\.0\./);
  assert.match(res.stdout, /Run `fsf update` to install it\./);
  assert.deepEqual(asked, ["/@dezignerdrugz%2ffirst-steps-forward/latest"]);
  // --check never installs: the version on disk and the data folder are untouched.
  assert.equal(JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version, "0.1.31");
  assert.equal(existsSync(path.join(home, ".fsf")), false);
});

test("fsf update asks an FSF that is already running instead of installing on its own", async () => {
  const dir = scratch("server");
  const home = path.join(dir, "home");
  mkdirSync(home, { recursive: true });
  const { root } = projectInstall(dir);
  const status = {
    version: "0.1.31",
    kind: "npm",
    canUpdate: true,
    message: null,
    checkedAt: null,
    checkError: null,
    canRestart: true,
    restartHint: "fsf",
    updateBy: "install",
    installedVersion: "0.1.31",
    latest: "0.2.0",
    latestLabel: "0.2.0",
    updateAvailable: true,
    state: "idle",
    target: null,
    error: null,
    waitingFor: 0,
  };
  const calls = [];
  const { port } = await listen((req, res) => {
    const route = `${req.method} ${new URL(req.url ?? "/", "http://127.0.0.1").pathname}`;
    // A root probe is unrelated to the update API; track the CLI's API requests below.
    if (route !== "GET /") calls.push(route);
    res.setHeader("content-type", "application/json");
    if (req.method === "GET" && req.url === "/api/hello")
      return res.end(JSON.stringify({ fsf: true, name: "test", version: "0.1.31" }));
    if (req.method === "POST" && req.url === "/api/update/check")
      return res.end(JSON.stringify(status));
    if (req.method === "POST" && req.url === "/api/update/start") {
      res.statusCode = 202;
      return res.end(JSON.stringify({ ...status, state: "installing", target: "0.2.0" }));
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "Not found." }));
  });
  // The fake registry 404s here as well: this test can never reach the real one.
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    PORT: "0",
    FSF_STOCK_ROOT: root,
    FSF_UPDATE_REGISTRY: `http://127.0.0.1:${port}`,
  };

  const checked = await runCli(["update", "--check", "--port", String(port)], env);
  assert.equal(checked.status, 0, checked.stderr || checked.stdout);
  assert.match(checked.stdout, /A newer version is available: 0\.2\.0\./);
  assert.deepEqual(calls, ["GET /api/hello", "POST /api/update/check"]);

  calls.length = 0;
  const updated = await runCli(["update", "--port", String(port)], env);
  assert.equal(updated.status, 0, updated.stderr || updated.stdout);
  assert.match(
    updated.stdout,
    /FSF 0\.2\.0 is installing\. FSF restarts once no agent is working\./,
  );
  assert.deepEqual(calls, ["GET /api/hello", "POST /api/update/check", "POST /api/update/start"]);
  // The running server does the install, so nothing was replaced here.
  assert.equal(JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version, "0.1.31");
  assert.equal(existsSync(path.join(home, ".fsf")), false);
});

test("fsf update finds a server that answers the fsf hello, and never an old-style ade one", async () => {
  const { findRunningServer } = await import("./cli-update.mjs");
  const dir = scratch("hello");
  const dataDir = path.join(dir, "home");
  mkdirSync(dataDir, { recursive: true });
  const legacy = await listen((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ade: true, name: "old", version: "0.1.20" }));
  });
  assert.equal(
    await findRunningServer({ ports: [legacy.port], dataDir }),
    null,
    "a peer built before the rename is not an FSF this command updates",
  );
  const current = await listen((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ fsf: true, name: "current", version: "0.1.31" }));
  });
  assert.deepEqual(await findRunningServer({ ports: [current.port], dataDir }), {
    base: `http://127.0.0.1:${current.port}`,
    token: "",
  });
  assert.deepEqual(await findRunningServer({ ports: [legacy.port, current.port], dataDir }), {
    base: `http://127.0.0.1:${current.port}`,
    token: "",
  });
});
