// POST /api/shutdown: ADE Desktop's Stop for an ADE it did not start. In-process for the guard
// and the 409 (HOME remapped before ade-local is imported), then a real `ade` process on an
// ephemeral port (never 3100) that must answer, exit 0 and stop answering.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const home = mkdtempSync(path.join(os.tmpdir(), "ade-shutdown-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
const dataDir = path.join(home, ".ade");
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const seed = (dir) => {
  const at = Date.now();
  writeFileSync(
    path.join(dir, "workspace.json"),
    JSON.stringify({
      projects: [{ id: "p1", name: "demo", path: home, defaultAgent: "codex", addedAt: at }],
      sessions: [
        {
          id: "s1",
          projectId: "p1",
          agentId: "codex",
          createdBy: "codex",
          request: "work",
          criteria: "",
          status: "complete",
          messages: [],
          changes: [],
          checks: [],
          logs: [],
          createdAt: at,
          updatedAt: at,
        },
      ],
      processes: [],
    }),
  );
  // A fresh probe result, so ADE never runs the real agent CLIs.
  writeFileSync(
    path.join(dir, "agents-status.json"),
    JSON.stringify({ fetchedAt: Date.now(), agents: [] }),
  );
};
seed(dataDir);
process.env.HOME = home;
process.env.USERPROFILE = home;
// Exposed with a token: the token alone must still not stop ADE.
process.env.ADE_HOST = "0.0.0.0";
process.env.ADE_TOKEN = "shutdown-test-token";

const { handle, start, _getSessionForTest } = await import("./ade-local.mjs");
const { setStopper } = await import("./launcher.mjs");
const { callApi } = await import("./api-request.test-helper.mjs");
await start();
let stops = 0;
setStopper(() => {
  stops++;
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const local = (extra = {}) =>
  callApi(handle, {
    url: "http://127.0.0.1:3100/api/shutdown",
    method: "POST",
    body: {},
    ...extra,
  });

test("hello says this ADE can be asked to stop", async () => {
  const res = await callApi(handle, { url: "http://127.0.0.1:3100/api/hello" });
  assert.equal((await res.json()).canShutdown, true);
});

test("other machines can't stop ADE, even with the token", async () => {
  const lan = { url: "http://192.168.1.20:3100/api/shutdown", remoteAddress: "192.168.1.50" };
  const without = await local(lan);
  assert.equal(without.status, 401);
  const withToken = await local({
    ...lan,
    headers: { authorization: "Bearer shutdown-test-token" },
  });
  assert.equal(withToken.status, 403);
  assert.match((await withToken.json()).error, /only from this machine/);
  // A page on another site, through this machine's browser.
  const crossSite = await local({ headers: { origin: "https://evil.example" } });
  assert.ok([401, 403].includes(crossSite.status), String(crossSite.status));
  await settle();
  assert.equal(stops, 0);
});

test("POST only", async () => {
  const res = await callApi(handle, { url: "http://127.0.0.1:3100/api/shutdown" });
  assert.equal(res.status, 405);
  await settle();
  assert.equal(stops, 0);
});

test("with an agent working: 409 and the count, unless forced", async () => {
  const session = _getSessionForTest("s1");
  session.status = "working";
  try {
    const busy = await local();
    assert.equal(busy.status, 409);
    const answer = await busy.json();
    assert.equal(answer.working, 1);
    assert.match(answer.error, /1 agent is working/);
    await settle();
    assert.equal(stops, 0);
    const forced = await local({ body: { force: true } });
    assert.equal(forced.status, 202);
    assert.deepEqual(await forced.json(), { ok: true, stopping: true, working: 1 });
    await settle();
    assert.equal(stops, 1, "stops after answering");
  } finally {
    session.status = "complete";
  }
});

const bin = fileURLToPath(new URL("../../bin/ade.mjs", import.meta.url));

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const { port } = /** @type {net.AddressInfo} */ (server.address());
  await new Promise((resolve) => server.close(() => resolve(undefined)));
  return port;
}

const answers = (port) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });

test("a real `ade` answers, exits 0, and its port stops answering", async () => {
  const childHome = mkdtempSync(path.join(home, "real-"));
  mkdirSync(path.join(childHome, ".ade"), { recursive: true });
  seed(path.join(childHome, ".ade"));
  const port = await freePort();
  assert.notEqual(port, 3100);
  const child = spawn(process.execPath, [bin, "--port", String(port), "--stock"], {
    env: {
      PATH: process.env.PATH ?? "",
      HOME: childHome,
      USERPROFILE: childHome,
      TMPDIR: childHome,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
  try {
    const deadline = Date.now() + 30_000;
    while (!output.includes("ADE is listening")) {
      assert.ok(Date.now() < deadline, `ade did not start:\n${output}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const res = await fetch(`http://127.0.0.1:${port}/api/shutdown`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: `http://127.0.0.1:${port}` },
      body: "{}",
    });
    assert.equal(res.status, 202, output);
    assert.equal((await res.json()).stopping, true);
    const code = await Promise.race([
      exited,
      new Promise((resolve) => setTimeout(() => resolve("timeout"), 15_000)),
    ]);
    assert.equal(code, 0, output);
    assert.equal(await answers(port), false);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
});
