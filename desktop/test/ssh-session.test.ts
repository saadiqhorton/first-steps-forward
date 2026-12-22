// The single-sign-in session: one ssh run carries the forward and the session script. These tests run the
// real /bin/sh on the fake remote box (fake-ssh.ts), so the probe, install and start steps really run.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sessionArgs } from "../main/ssh/args.ts";
import { SESSION_SCRIPT } from "../main/ssh/ensure.ts";
import { Tunnel, type TunnelStatus } from "../main/ssh/tunnel.ts";
import { remoteEnv, stopRemoteFsf, writeFakeSsh } from "./fixtures/fake-ssh.ts";
import { startFixture } from "./fixtures/fsf-fixture.ts";

const posix = { skip: process.platform === "win32" };

/** Reserve an unused test port from this file's slice, away from the other SSH test processes. */
function freePort(min: number, max: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = (port: number): void => {
      if (port > max) {
        reject(new Error(`No free test port between ${min} and ${max}`));
        return;
      }
      const server = net.createServer();
      server.once("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE") probe(port + 1);
        else reject(error);
      });
      server.listen(port, "127.0.0.1", () => {
        server.close((error) => (error ? reject(error) : resolve(port)));
      });
    };
    probe(min);
  });
}

const LOCAL_TEST_PORTS = { min: 3360, max: 3379 };
const REMOTE_TEST_PORTS = { min: 3380, max: 3399 };

/** One fake ssh and one fake remote box. The Tunnel gets `bin` and `env`, so no real ssh or ~/.ssh is used. */
function makeBox(scenario: string, extra: Record<string, string> = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ssh-session-"));
  const bin = writeFakeSsh(path.join(root, "bin"));
  const log = path.join(root, "ssh.log");
  const env = remoteEnv(root, scenario, path.dirname(bin), { FAKE_SSH_LOG: log, ...extra });
  return {
    root,
    bin,
    env,
    log,
    /** The argv of every ssh run this box saw, in order. */
    argvs: (): string[][] =>
      existsSync(log)
        ? readFileSync(log, "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => (JSON.parse(line) as { args: string[] }).args)
        : [],
    remotePath: (...parts: string[]) => path.join(root, "remote", ...parts),
    done() {
      stopRemoteFsf(root);
      rmSync(root, { recursive: true, force: true });
    },
  };
}

type Box = ReturnType<typeof makeBox>;

async function until(check: () => boolean, label: string, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function connect(b: Box, fixedRemotePort?: number) {
  const localPort = await freePort(LOCAL_TEST_PORTS.min, LOCAL_TEST_PORTS.max);
  const remotePort = fixedRemotePort ?? (await freePort(REMOTE_TEST_PORTS.min, REMOTE_TEST_PORTS.max));
  const statuses: TunnelStatus[] = [];
  const tunnel = new Tunnel({
    target: "me@box",
    localPort,
    remotePort,
    bin: b.bin,
    env: b.env,
    onStatus: (status) => statuses.push(status),
  });
  return { tunnel, statuses, localPort, remotePort };
}

const sawState = (statuses: TunnelStatus[], state: TunnelStatus["state"]) => statuses.some((s) => s.state === state);

test("sh -c hands the answer line to read: the script is an argument, so stdin is only the answer", posix, async () => {
  // Why the session is `sh -c`, not `sh -s`: under `sh -s` the script itself is on stdin, and `read` takes
  // the script's own next line. A stub with the same read step shows the answer arrives intact.
  const script = 'echo "FSF-ASK install"\nIFS= read -r answer\necho "GOT:[$answer]"\n';
  const child = spawn("/bin/sh", ["-c", script, "sh", "3300"], { env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin" }, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    out += chunk;
    if (out.includes("FSF-ASK install")) child.stdin.end("install\n");
  });
  const timer = setTimeout(() => child.kill(), 5000);
  const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
  clearTimeout(timer);
  assert.equal(code, 0);
  assert.match(out, /GOT:\[install\]/);
});

test("sessionArgs: one ssh run with the forward and the session, no -N, the port and floor are the only values", () => {
  const args = sessionArgs({ target: "me@box", localPort: 3210, remotePort: 7700, script: SESSION_SCRIPT, nodeFloor: "22.12.0" });
  const L = args.indexOf("-L");
  assert.equal(args[L + 1], "127.0.0.1:3210:127.0.0.1:7700");
  assert.equal(args.includes("-N"), false, "the session runs a command, so no -N");
  assert.ok(args.includes("ExitOnForwardFailure=yes"));
  assert.ok(args.includes("BatchMode=yes"));
  const dashes = args.indexOf("--");
  assert.equal(args[dashes + 1], "me@box");
  assert.equal(args.length, dashes + 3, "the target, then one remote command word");
  assert.match(args[dashes + 2] as string, /^sh -c '/);
  assert.ok((args[dashes + 2] as string).endsWith("' sh 7700 22.12.0"));
  assert.equal(args.some((a) => a.includes("me@box") && a !== "me@box"), false);
  assert.throws(() => sessionArgs({ target: "me@box", localPort: 3210, remotePort: 7700, script: SESSION_SCRIPT, nodeFloor: "22" }));
});

test("install answer: fsf is installed and started in the same session, and the forward carries a request", { ...posix, timeout: 120_000 }, async () => {
  const b = makeBox("fsf-missing");
  const { tunnel, statuses, localPort } = await connect(b);
  try {
    tunnel.start();
    await until(() => statuses.some((s) => s.state === "installing" && s.install !== undefined), "the install question");
    assert.equal(tunnel.answer(true), true);
    await until(() => sawState(statuses, "online"), "online through the forward");

    const res = await fetch(`http://127.0.0.1:${localPort}/api/hello`);
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { fsf?: boolean }).fsf, true);

    const runs = b.argvs();
    assert.equal(runs.length, 1, "one sign-in per connect: the install and the start share one ssh run");
    assert.ok(runs[0]?.includes("-L") && !runs[0].includes("-N"));

    const pids = readFileSync(b.remotePath("home", ".fake-fsf-pids"), "utf8").trim().split(/\s+/).map(Number);
    tunnel.stop();
    await new Promise((resolve) => setTimeout(resolve, 300));
    // Stop kills the ssh only; the remote fsf is nohup'd and keeps running, as local FSF does.
    assert.doesNotThrow(() => process.kill(pids[0] as number, 0), "the remote fsf should keep running after the Desktop stops");
  } finally {
    tunnel.stop();
    b.done();
  }
});

test("skip answer: the session ends with install-declined and never starts fsf", { ...posix, timeout: 60_000 }, async () => {
  const b = makeBox("fsf-missing");
  const { tunnel, statuses } = await connect(b);
  try {
    tunnel.start();
    await until(() => statuses.some((s) => s.state === "installing" && s.install !== undefined), "the install question");
    assert.equal(tunnel.answer(false), true);
    await until(() => statuses.at(-1)?.state === "error", "the error");
    assert.equal(statuses.at(-1)?.error?.code, "install-declined");
    assert.equal(sawState(statuses, "starting"), false);
    assert.equal(sawState(statuses, "online"), false);
    assert.equal(existsSync(b.remotePath("bin", "fsf")), false, "npm never ran, so nothing was installed");
    assert.equal(existsSync(b.remotePath("home", ".fake-fsf-pids")), false, "no fsf was started");
  } finally {
    tunnel.stop();
    b.done();
  }
});

test("old node: the session stops before the install question and starts nothing", { ...posix, timeout: 60_000 }, async () => {
  const b = makeBox("old-node");
  const { tunnel, statuses } = await connect(b);
  try {
    tunnel.start();
    await until(() => statuses.at(-1)?.state === "error", "the error");
    assert.equal(statuses.at(-1)?.error?.code, "old-node");
    assert.match(statuses.at(-1)?.error?.message ?? "", /Node\.js v20\.11\.0/);
    assert.equal(sawState(statuses, "installing"), false, "no install question for an old Node");
    assert.equal(existsSync(b.remotePath("home", ".fake-fsf-pids")), false, "no fsf was started on the old Node");
  } finally {
    tunnel.stop();
    b.done();
  }
});

test("no node: the session stops with no-node and asks nothing", { ...posix, timeout: 60_000 }, async () => {
  const b = makeBox("no-node");
  const { tunnel, statuses } = await connect(b);
  try {
    tunnel.start();
    try {
      await until(() => statuses.at(-1)?.state === "error", "the error", 30_000);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`${reason}; statuses=${JSON.stringify(statuses)}; ssh=${JSON.stringify(b.argvs())}`, { cause: error });
    }
    assert.equal(statuses.at(-1)?.error?.code, "no-node");
    assert.equal(sawState(statuses, "installing"), false);
  } finally {
    tunnel.stop();
    b.done();
  }
});

test("a scenario that answers FSF-ASK itself holds the session open and comes online", { ...posix, timeout: 120_000 }, async () => {
  const b = makeBox("fsf-missing", { FAKE_SSH_ANSWER: "install" });
  const { tunnel, statuses, localPort } = await connect(b);
  try {
    tunnel.start();
    await until(() => sawState(statuses, "online"), "online, answered by fake-ssh", 90_000);
    assert.equal(sawState(statuses, "installing"), true, "the question was shown before fake-ssh answered it");
    assert.equal(((await (await fetch(`http://127.0.0.1:${localPort}/api/hello`)).json()) as { fsf?: boolean }).fsf, true);
  } finally {
    tunnel.stop();
    b.done();
  }
});

// Live session scenarios that were tested through the removed ensureFsf path (ssh-ensure.test.ts). Each
// one now runs through the Tunnel, the only path the app uses.

test("node-via-nvm: Node only under ~/.nvm is found through nvm.sh, and the session comes online", { ...posix, timeout: 120_000 }, async () => {
  const b = makeBox("node-via-nvm");
  const { tunnel, statuses, localPort } = await connect(b);
  try {
    tunnel.start();
    await until(() => sawState(statuses, "online"), "online", 90_000);
    assert.equal(((await (await fetch(`http://127.0.0.1:${localPort}/api/hello`)).json()) as { fsf?: boolean }).fsf, true);
  } finally {
    tunnel.stop();
    b.done();
  }
});

test("npm EACCES: the install stops with npm's own error line and FSF is not started", { ...posix, timeout: 120_000 }, async () => {
  const b = makeBox("npm-eacces", { FAKE_SSH_ANSWER: "install" });
  const { tunnel, statuses } = await connect(b);
  try {
    tunnel.start();
    await until(() => statuses.at(-1)?.state === "error", "the error", 90_000);
    const error = statuses.at(-1)?.error;
    assert.equal(error?.code, "install-eacces");
    assert.match(error?.message ?? "", /EACCES/);
    assert.match(error?.detail ?? "", /npm error code EACCES/, "npm's own line is the detail");
    assert.equal(existsSync(b.remotePath("home", ".fake-fsf-pids")), false, "fsf never started");
  } finally {
    tunnel.stop();
    b.done();
  }
});

test("port taken: something other than FSF answers the port, and the session stops with port-taken", { ...posix, timeout: 60_000 }, async () => {
  const b = makeBox("port-taken");
  const remotePort = await freePort(REMOTE_TEST_PORTS.min, REMOTE_TEST_PORTS.max);
  // A plain HTTP answer that is not FSF's hello.
  const other = net.createServer((socket) => socket.end("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"));
  await new Promise<void>((resolve) => other.listen(remotePort, "127.0.0.1", () => resolve()));
  const statuses: TunnelStatus[] = [];
  const tunnel = new Tunnel({ target: "me@box", localPort: await freePort(LOCAL_TEST_PORTS.min, LOCAL_TEST_PORTS.max), remotePort, bin: b.bin, env: b.env, onStatus: (s) => statuses.push(s) });
  try {
    tunnel.start();
    await until(() => statuses.at(-1)?.state === "error", "the error");
    assert.equal(statuses.at(-1)?.error?.code, "port-taken");
    assert.equal(sawState(statuses, "online"), false);
    assert.equal(existsSync(b.remotePath("home", ".fake-fsf-pids")), false, "fsf was not started over another answer");
  } finally {
    tunnel.stop();
    other.close();
    b.done();
  }
});

test("hello already up: FSF already answers the port, so the start step never runs", { ...posix, timeout: 60_000 }, async () => {
  const b = makeBox("ok");
  const fsf = await startFixture({ name: "remote fsf (already running)", hello: true });
  const { tunnel, statuses, localPort } = await connect(b, fsf.port);
  try {
    tunnel.start();
    await until(() => sawState(statuses, "online"), "online");
    assert.equal(((await (await fetch(`http://127.0.0.1:${localPort}/api/hello`)).json()) as { name?: string }).name, "remote fsf (already running)");
    assert.equal(existsSync(b.remotePath("home", ".fake-fsf-pids")), false, "the start step was not sent");
  } finally {
    tunnel.stop();
    await fsf.close();
    b.done();
  }
});

test("start timeout: fsf dies at once and hello never answers, so the attempt fails with its log and is retried", { ...posix, timeout: 120_000 }, async () => {
  const b = makeBox("start-timeout");
  const { tunnel, statuses } = await connect(b);
  try {
    tunnel.start();
    // start-timeout is not in STOP_CODES: a start can fail for a transient reason, so the tunnel backs off and retries.
    await until(() => statuses.at(-1)?.state === "reconnecting", "the retry after the failed start", 90_000);
    assert.equal(statuses.at(-1)?.error?.code, "start-timeout");
    assert.match(statuses.at(-1)?.error?.message ?? "", /did not answer/);
  } finally {
    tunnel.stop();
    b.done();
  }
});

test("a missing ssh executable is an error with its own code, not a crash", { ...posix, timeout: 30_000 }, async () => {
  const b = makeBox("ok");
  const statuses: TunnelStatus[] = [];
  const tunnel = new Tunnel({
    target: "me@box",
    localPort: await freePort(LOCAL_TEST_PORTS.min, LOCAL_TEST_PORTS.max),
    remotePort: await freePort(REMOTE_TEST_PORTS.min, REMOTE_TEST_PORTS.max),
    bin: path.join(b.root, "no-such-dir", "ssh"),
    env: b.env,
    onStatus: (s) => statuses.push(s),
  });
  try {
    tunnel.start();
    await until(() => statuses.at(-1)?.state === "error" || statuses.at(-1)?.state === "reconnecting", "the outcome");
    assert.equal(statuses.at(-1)?.state, "error", "a missing ssh is not retried");
    assert.equal(statuses.at(-1)?.error?.code, "ssh-missing");
  } finally {
    tunnel.stop();
    b.done();
  }
});
