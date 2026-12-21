// SshHosts, the connect path of an ssh server, end to end through the fake ssh (fake-ssh.ts): a box with
// fsf already running connects, a box without fsf installs on yes and stops on skip, Retry works after an
// error, and the rail's status mapping. The remote side is a real /bin/sh on a fake box; nothing touches the
// real ~/.ssh, ~/.fsf or port 3100 (every remote port here is a free port chosen by the test).
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ServerStore } from "../main/server-store.ts";
import { railStatusOf, SshHosts, sshStatusOf } from "../main/ssh/hosts.ts";
import { SshSecrets } from "../main/ssh/secrets.ts";
import type { TunnelStatus } from "../main/ssh/tunnel.ts";
import type { SshServerStatus } from "../shared/types.ts";
import { remoteEnv, sliceProbe, stopRemoteFsf, writeFakeSsh } from "./fixtures/fake-ssh.ts";
import { fakeKeyring } from "./fixtures/keyring.ts";

const posix = { skip: process.platform === "win32" };

/** A free loopback port (listen on 0, read it, close). Never 3100: a fake box's FSF listens on it. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

async function until(check: () => boolean, label: string, ms = 90_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** One SshHosts on a fake box of `scenario`, with its own saved-server file and a fake ssh on PATH. */
function makeHosts(scenario: string) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ssh-hosts-"));
  const bin = writeFakeSsh(path.join(root, "bin"));
  const env = remoteEnv(root, scenario, path.dirname(bin), { FAKE_SSH_LOG: path.join(root, "ssh.log") });
  const store = new ServerStore(path.join(root, "userData"));
  const seen = { online: [] as { id: string; activate: boolean }[], changes: 0 };
  const hosts = new SshHosts({
    store,
    secrets: new SshSecrets(path.join(root, "ssh"), fakeKeyring(true)),
    isFreePort: sliceProbe(3320, 3359),
    tunnel: { bin, env },
    onOnline: (id, activate) => seen.online.push({ id, activate }),
    onChange: () => (seen.changes += 1),
  });
  /** How many fake fsf processes this box started (each start writes its pid). */
  const fsfStarts = () => {
    const file = path.join(root, "remote", "home", ".fake-fsf-pids");
    return existsSync(file) ? readFileSync(file, "utf8").split(/\s+/).filter(Boolean).length : 0;
  };
  return {
    root,
    store,
    hosts,
    seen,
    fsfStarts,
    state: (id: string) => hosts.statusOf(id)?.state,
    done() {
      hosts.stopAll();
      stopRemoteFsf(root);
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("a box with fsf already running connects; a second connect answers hello and starts nothing", { ...posix, timeout: 180_000 }, async () => {
  const box = makeHosts("ok");
  try {
    const port = await freePort();
    const id = await box.hosts.addTarget("me@box", port);
    assert.equal(await box.hosts.addTarget("me@box", port), id, "the same target is the same saved server");
    await box.hosts.connect(id, { activate: true });
    await until(() => box.hosts.isOnline(id), "the first connect to come online");
    assert.deepEqual(box.seen.online, [{ id, activate: true }]);
    assert.equal(box.fsfStarts(), 1, "the first connect started fsf once");
    box.hosts.stop(id);
    assert.equal(box.hosts.statusOf(id), null, "Disconnect leaves no connection");

    await box.hosts.connect(id, { activate: false });
    await until(() => box.hosts.isOnline(id), "the second connect to come online");
    assert.equal(box.fsfStarts(), 1, "hello answered, so the second connect started nothing");
    box.hosts.stop(id);
  } finally {
    box.done();
  }
});

test("an SSH config target keeps OpenSSH's configured port instead of forcing port 22", { ...posix, timeout: 120_000 }, async () => {
  const box = makeHosts("ok");
  try {
    const id = await box.hosts.addTarget("studio-mac", await freePort(), 22, true);
    const transport = box.store.get(id)?.transport;
    assert.equal(transport?.kind, "ssh");
    assert.equal(transport?.kind === "ssh" && transport.useSshConfig, true);
    await box.hosts.connect(id, { activate: true });
    await until(() => box.hosts.isOnline(id), "the SSH config target to come online");
    const args = JSON.parse(readFileSync(path.join(box.root, "ssh.log"), "utf8").trim()) as { args: string[] };
    assert.equal(args.args.includes("-p"), false, "OpenSSH must read Port from ~/.ssh/config");
    box.hosts.stop(id);
  } finally {
    box.done();
  }
});

test("a box without fsf: the install answer yes installs FSF and connects", { ...posix, timeout: 180_000 }, async () => {
  const box = makeHosts("fsf-missing");
  try {
    const id = await box.hosts.addTarget("me@box", await freePort());
    await box.hosts.connect(id, { activate: true });
    await until(() => box.hosts.statusOf(id)?.install !== undefined, "the install question");
    assert.equal(box.hosts.statusOf(id)?.install?.title, "Install FSF on me@box?");
    assert.equal(box.fsfStarts(), 0, "nothing is installed or started before the answer");
    assert.equal(box.hosts.answer(id, true), true);
    await until(() => box.hosts.isOnline(id), "the install and start to come online");
    assert.equal(box.fsfStarts(), 1, "fsf was installed and started once");
    box.hosts.stop(id);
  } finally {
    box.done();
  }
});

test("a box without fsf: the skip answer is an error with the reason, and nothing starts", { ...posix, timeout: 120_000 }, async () => {
  const box = makeHosts("fsf-missing");
  try {
    const id = await box.hosts.addTarget("me@box", await freePort());
    await box.hosts.connect(id, { activate: true });
    await until(() => box.hosts.statusOf(id)?.install !== undefined, "the install question");
    assert.equal(box.hosts.answer(id, false), true);
    await until(() => box.hosts.statusOf(id)?.state === "error", "the skip to end in an error");
    const error = box.hosts.statusOf(id)?.error?.message ?? "";
    assert.match(error, /was not installed/, "the error says FSF was not installed");
    assert.equal(box.hosts.isOnline(id), false);
    assert.equal(box.fsfStarts(), 0, "skip starts nothing");
    assert.equal(box.hosts.answer(id, true), false, "no question is open any more");

    // Retry after an error asks again, and the answer yes connects.
    await box.hosts.connect(id, { activate: true });
    await until(() => box.hosts.statusOf(id)?.install !== undefined, "the install question again");
    box.hosts.answer(id, true);
    await until(() => box.hosts.isOnline(id), "the retry to come online");
    assert.equal(box.fsfStarts(), 1);
    box.hosts.stop(id);
  } finally {
    box.done();
  }
});

test("saved ssh servers reconnect without showing themselves: activate false is kept", { ...posix, timeout: 180_000 }, async () => {
  const box = makeHosts("ok");
  try {
    const id = await box.hosts.addTarget("me@box", await freePort());
    await box.hosts.connect(id, { activate: false });
    await until(() => box.hosts.isOnline(id), "the background connect to come online");
    assert.deepEqual(box.seen.online, [{ id, activate: false }]);
    box.hosts.stopAll();
    assert.equal(box.hosts.statusOf(id), null, "stopAll leaves no connection");
  } finally {
    box.done();
  }
});

test("the rail's status: connecting, installing and starting are loading; reconnecting and error are offline with the line", () => {
  const base = { status: "online" as const, error: null };
  const at = (state: SshServerStatus["state"], extra: Partial<SshServerStatus> = {}): SshServerStatus => ({ state, ...extra });
  assert.deepEqual(railStatusOf(null, base), base, "a direct server keeps its own status");
  assert.deepEqual(railStatusOf(at("connecting"), base), { status: "loading", error: null });
  assert.deepEqual(railStatusOf(at("installing", { install: { title: "t", body: "b" } }), base), { status: "loading", error: null });
  assert.deepEqual(railStatusOf(at("starting"), base), { status: "loading", error: null });
  assert.deepEqual(railStatusOf(at("online"), base), base, "online is the view's own status");
  assert.deepEqual(railStatusOf(at("offline"), base), base, "not connected is the view's own status");
  assert.deepEqual(
    railStatusOf(at("reconnecting", { retryInMs: 2000, error: { message: "ssh exited" } }), base),
    { status: "offline", error: "ssh exited" },
  );
  assert.deepEqual(railStatusOf(at("reconnecting"), base), { status: "offline", error: "The connection dropped. Reconnecting…" });
  assert.deepEqual(
    railStatusOf(at("error", { error: { message: "FSF was not installed on box, so nothing was started." } }), base),
    { status: "offline", error: "FSF was not installed on box, so nothing was started." },
  );
});

test("sshStatusOf: a stopped tunnel shows nothing; the install question and the detail line are carried", () => {
  const status = (partial: Partial<TunnelStatus>): TunnelStatus => ({ state: "connecting", target: "me@box", localPort: 3200, remotePort: 3100, attempt: 0, ...partial });
  assert.equal(sshStatusOf(status({ state: "offline" })), null);
  assert.deepEqual(sshStatusOf(null), { state: "connecting" });
  assert.deepEqual(
    sshStatusOf(status({ state: "installing", install: { title: "Install FSF on box?", body: "npm" } })),
    { state: "installing", install: { title: "Install FSF on box?", body: "npm" } },
  );
  assert.deepEqual(
    sshStatusOf(status({ state: "error", error: { code: "install-failed", message: "npm could not install", detail: "EPERM" } })),
    { state: "error", error: { message: "npm could not install", detail: "EPERM" } },
  );
});
