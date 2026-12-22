// Phase 5: in-app sign-in. The askpass helper (resources/fsf-askpass) runs for each of ssh's prompts of an
// interactive run. These tests run the real helper and a real Tunnel or SshHosts against fake-ssh.ts, which
// runs $SSH_ASKPASS as ssh does with SSH_ASKPASS_REQUIRE=force. Nothing touches ~/.ssh or a real host.
// The helper needs socat or nc on PATH (posix); the end-to-end tests skip with that reason when neither is there.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { PassThrough } from "node:stream";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { askpassEnv, sessionArgs, sshOptions, tunnelArgs } from "../main/ssh/args.ts";
import { classifyPrompt, startAskpass, type AskHandler, type AskPrompt } from "../main/ssh/askpass.ts";
import { SESSION_SCRIPT } from "../main/ssh/ensure.ts";
import { refusalFor, SshHosts } from "../main/ssh/hosts.ts";
import { SshSecrets } from "../main/ssh/secrets.ts";
import { SIGN_IN_NEEDED, Tunnel, type TunnelStatus } from "../main/ssh/tunnel.ts";
import { ServerStore } from "../main/server-store.ts";
import { ASKPASS_SCENARIOS, remoteEnv, sliceProbe, stopRemoteFsf, writeFakeSsh } from "./fixtures/fake-ssh.ts";
import { fakeKeyring } from "./fixtures/keyring.ts";

const HELPER = path.join(import.meta.dirname, "..", "resources", "fsf-askpass");
const posix = process.platform === "win32" ? { skip: "the helper under test is the POSIX sh script" } : {};
const hasTool = (name: string) => (process.env["PATH"] ?? "").split(path.delimiter).some((dir) => dir && existsSync(path.join(dir, name)));
const e2e = process.platform === "win32" ? { skip: "the helper under test is the POSIX sh script" } : hasTool("socat") || hasTool("nc") ? {} : { skip: "needs socat or nc on PATH for the helper" };

const SECRET = ASKPASS_SCENARIOS["askpass-password"]?.accept ?? "";
const PASSPHRASE = ASKPASS_SCENARIOS["askpass-passphrase"]?.accept ?? "";

/** A free loopback port: listen on 0, read it, close. */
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

async function until(check: () => boolean, label: string, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * One fake ssh and one fake remote box. The socket folder is short (a unix socket path is capped near 108
 * bytes), and PATH keeps the user's, so the helper can find socat, as it would under the real ssh.
 */
function makeBox(scenario: string) {
  const root = mkdtempSync(path.join(os.tmpdir(), "aa"));
  const bin = writeFakeSsh(path.join(root, "bin"));
  const log = path.join(root, "ssh.log");
  const env = remoteEnv(root, scenario, path.dirname(bin), { FAKE_SSH_LOG: log });
  env["PATH"] = `${path.dirname(bin)}${path.delimiter}${process.env["PATH"] ?? ""}`;
  return {
    root,
    bin,
    env,
    log,
    askDir: path.join(root, "a"),
    /** Every spawn the tunnel made, with its argv and env (the env is what ssh was given). */
    spawns: [] as { args: string[]; env: NodeJS.ProcessEnv }[],
    spawnImpl(command: string, args: readonly string[], options: SpawnOptions) {
      this.spawns.push({ args: [...args], env: options.env ?? {} });
      return spawn(command, [...args], options);
    },
    done() {
      stopRemoteFsf(root);
      rmSync(root, { recursive: true, force: true });
    },
  };
}

type Box = ReturnType<typeof makeBox>;

/** An interactive tunnel on a box, answered by `handler`. The statuses it reports are collected. */
async function interactiveTunnel(box: Box, handler: AskHandler) {
  const localPort = await freePort();
  const remotePort = await freePort();
  const statuses: TunnelStatus[] = [];
  const tunnel = new Tunnel({
    target: "me@box",
    localPort,
    remotePort,
    bin: box.bin,
    env: box.env,
    auth: "interactive",
    askpass: { helper: HELPER, dir: box.askDir, handler },
    spawnImpl: (command, args, options) => box.spawnImpl(command, args, options),
    onStatus: (status) => statuses.push(status),
  });
  return { tunnel, statuses };
}

const last = (statuses: TunnelStatus[]) => statuses.at(-1);

/** Runs the real helper with `env` and the prompt as argv[1]. Returns its exit code and output. */
function runHelper(prompt: string, env: Record<string, string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(HELPER, [prompt], { env: { PATH: process.env["PATH"] ?? "", ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (c: string) => (stdout += c));
    child.stderr.on("data", (c: string) => (stderr += c));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

test("classifyPrompt: password, passphrase, host key, changed key and other prompts keep ssh's text", () => {
  assert.deepEqual(
    { kind: classifyPrompt("fake-user@box's password: ").kind, masked: classifyPrompt("fake-user@box's password: ").masked },
    { kind: "password", masked: true },
  );
  const pass = classifyPrompt("Enter passphrase for key '/home/me/.ssh/id_ed25519': ");
  assert.equal(pass.kind, "passphrase");
  assert.equal(pass.masked, true);
  const hostKey = classifyPrompt(ASKPASS_SCENARIOS["askpass-hostkey"]?.prompt ?? "", "confirm");
  assert.equal(hostKey.kind, "hostkey");
  assert.equal(hostKey.masked, false);
  assert.equal(hostKey.host, "box");
  assert.equal(hostKey.fingerprint, "SHA256:FakeFingerprintUnknown000000000000000000000");
  assert.match(hostKey.text, /\n/, "a host key prompt keeps its lines");
  assert.equal(classifyPrompt("REMOTE HOST IDENTIFICATION HAS CHANGED", "confirm").kind, "hostkey-changed");
  const other = classifyPrompt("Verification code for fake-user: ");
  assert.equal(other.kind, "other");
  assert.equal(other.text, "Verification code for fake-user: ", "an other prompt is shown verbatim");
  assert.equal(other.masked, true);
});

test("the mode switch: interactive prompts once and never sets BatchMode; unattended is BatchMode=yes", () => {
  const interactive = sshOptions("interactive");
  assert.ok(interactive.includes("NumberOfPasswordPrompts=1"));
  assert.ok(!interactive.some((o) => o.startsWith("BatchMode")), "no BatchMode on an interactive run");
  const unattended = sshOptions("unattended");
  assert.ok(unattended.includes("BatchMode=yes"));
  assert.ok(!unattended.some((o) => o.startsWith("NumberOfPasswordPrompts")));
  assert.deepEqual(sshOptions(), unattended, "the default is unattended");
  const target = { target: "me@box", localPort: 3200, remotePort: 3100, script: SESSION_SCRIPT, nodeFloor: "22.12.0" };
  assert.ok(sessionArgs({ ...target, auth: "interactive" }).includes("NumberOfPasswordPrompts=1"));
  assert.ok(!sessionArgs({ ...target, auth: "interactive" }).includes("BatchMode=yes"));
  assert.ok(sessionArgs(target).includes("BatchMode=yes"), "a run built without a mode is unattended");
  for (const args of [sessionArgs({ ...target, auth: "interactive" }), tunnelArgs({ target: "me@box", localPort: 3200, remotePort: 3100, auth: "interactive" })]) {
    assert.ok(!args.some((a) => /StrictHostKeyChecking|HostKeyAlgorithms=|UserKnownHostsFile/.test(a)), "no flag lowers host-key checking");
  }
});

test("askpassEnv gives ssh the helper and the channel, and refuses a malformed nonce", () => {
  const env = askpassEnv({ helper: "/app/fsf-askpass", channel: "/tmp/x/abc.sock", nonce: "0123456789abcdef0123456789abcdef" });
  assert.deepEqual(env, {
    SSH_ASKPASS: "/app/fsf-askpass",
    SSH_ASKPASS_REQUIRE: "force",
    FSF_ASKPASS_CHANNEL: "/tmp/x/abc.sock",
    FSF_ASKPASS_NONCE: "0123456789abcdef0123456789abcdef",
  });
  assert.throws(() => askpassEnv({ helper: "/app/fsf-askpass", channel: "/tmp/x", nonce: "not-a-nonce" }));
  assert.throws(() => askpassEnv({ helper: "/app/fsf-askpass", channel: 'a"b', nonce: "0123456789abcdef0123456789abcdef" }));
});

test("refusalFor: a changed host key is refused, and on Windows a password is refused as unverified", () => {
  const changed = classifyPrompt("REMOTE HOST IDENTIFICATION HAS CHANGED");
  assert.deepEqual(refusalFor(changed, "linux"), { ok: false, reason: "changed" });
  assert.deepEqual(refusalFor(changed, "win32"), { ok: false, reason: "changed" });
  const password = classifyPrompt("me@box's password: ");
  assert.deepEqual(refusalFor(password, "win32"), { ok: false, reason: "unverified" });
  assert.equal(refusalFor(password, "linux"), null);
  assert.equal(refusalFor(classifyPrompt(ASKPASS_SCENARIOS["askpass-hostkey"]?.prompt ?? "", "confirm"), "win32"), null);
});

test("the helper prints the one answer and exits 0; a cancel exits 1", { ...posix, ...e2e }, async () => {
  const box = makeBox("askpass-password");
  try {
    const seen: AskPrompt[] = [];
    const run = startAskpass({
      dir: box.askDir,
      handler: async (prompt) => {
        seen.push(prompt);
        return seen.length === 1 ? { ok: true, answer: "helper-answer-1" } : { ok: false, reason: "cancel" };
      },
    });
    const env = { FSF_ASKPASS_CHANNEL: run.channel, FSF_ASKPASS_NONCE: run.nonce };
    const ok = await runHelper("me@box's password: ", env);
    assert.equal(ok.code, 0);
    assert.equal(ok.stdout, "helper-answer-1\n", "the answer is printed, and only that");
    const cancelled = await runHelper("me@box's password: ", env);
    assert.equal(cancelled.code, 1);
    assert.equal(cancelled.stdout, "");
    assert.equal(seen[0]?.text, "me@box's password: ");
    assert.equal(seen[0]?.kind, "password");
    run.close();
  } finally {
    box.done();
  }
});

test("the helper without a channel exits 1 and asks nothing", { ...posix }, async () => {
  const result = await runHelper("me@box's password: ", {});
  assert.equal(result.code, 1);
  assert.match(result.stderr, /channel is not set/);
});

test("a wrong nonce is refused: the handler never runs, and the helper exits 1", { ...posix, ...e2e }, async () => {
  const box = makeBox("askpass-password");
  try {
    let calls = 0;
    const run = startAskpass({
      dir: box.askDir,
      handler: async () => {
        calls += 1;
        return { ok: true, answer: "should-not-be-sent" };
      },
    });
    const wrong = await runHelper("me@box's password: ", { FSF_ASKPASS_CHANNEL: run.channel, FSF_ASKPASS_NONCE: "f".repeat(32) });
    assert.equal(wrong.code, 1);
    assert.equal(wrong.stdout, "", "no answer is printed for a refused request");
    assert.equal(calls, 0);
    assert.equal(run.outcome(), "bad-nonce");
    run.close();
  } finally {
    box.done();
  }
});

test("the answer is redacted from text the run reports, and nothing else", { ...posix, ...e2e }, async () => {
  const box = makeBox("askpass-password");
  try {
    const run = startAskpass({ dir: box.askDir, handler: async () => ({ ok: true, answer: "hunter2-long" }) });
    const result = await runHelper("me@box's password: ", { FSF_ASKPASS_CHANNEL: run.channel, FSF_ASKPASS_NONCE: run.nonce });
    assert.equal(result.stdout, "hunter2-long\n");
    assert.equal(run.redact("ssh said hunter2-long and Permission denied"), "ssh said •••• and Permission denied");
    run.close();
    assert.equal(existsSync(run.channel), false, "the socket is gone once the run closes");
  } finally {
    box.done();
  }
});

for (const [scenario, kind, text] of [
  ["askpass-password", "password", ASKPASS_SCENARIOS["askpass-password"]?.prompt],
  ["askpass-passphrase", "passphrase", ASKPASS_SCENARIOS["askpass-passphrase"]?.prompt],
  ["askpass-mfa-text", "other", ASKPASS_SCENARIOS["askpass-mfa-text"]?.prompt],
] as const) {
  test(`${scenario}: the prompt reaches the handler as ${kind}, the answer is delivered, and the tunnel comes online`, { ...e2e }, async () => {
    const box = makeBox(scenario);
    try {
      const asked: AskPrompt[] = [];
      const secret = ASKPASS_SCENARIOS[scenario]?.accept ?? "";
      const { tunnel, statuses } = await interactiveTunnel(box, async (prompt) => {
        asked.push(prompt);
        return { ok: true, answer: secret };
      });
      tunnel.start();
      await until(() => last(statuses)?.state === "online" || last(statuses)?.state === "error", "online");
      assert.equal(last(statuses)?.state, "online", JSON.stringify(last(statuses)?.error));
      assert.equal(asked.length, 1, "one prompt for one sign-in");
      assert.equal(asked[0]?.kind, kind);
      assert.equal(asked[0]?.text, text);
      assert.equal(asked[0]?.masked, true);
      tunnel.stop();
    } finally {
      box.done();
    }
  });
}

test("a wrong password is the real auth error, after one prompt and no retry", { ...e2e }, async () => {
  const box = makeBox("askpass-password");
  try {
    const asked: AskPrompt[] = [];
    const { tunnel, statuses } = await interactiveTunnel(box, async (prompt) => {
      asked.push(prompt);
      return { ok: true, answer: "not-the-password" };
    });
    tunnel.start();
    await until(() => last(statuses)?.state === "error", "the auth error");
    const error = last(statuses)?.error;
    assert.equal(error?.code, "auth");
    assert.equal(error?.signIn, undefined, "an interactive failure is not Sign in needed");
    assert.match(error?.detail ?? "", /Permission denied \(password\)/);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(asked.length, 1, "one prompt");
    assert.equal(box.spawns.length, 1, "one ssh run: nothing retried itself");
    assert.ok(!statuses.some((s) => s.state === "reconnecting"), "no retry was scheduled");
  } finally {
    box.done();
  }
});

test("cancel gives its own message, not an auth failure", { ...e2e }, async () => {
  const box = makeBox("askpass-password");
  try {
    const { tunnel, statuses } = await interactiveTunnel(box, async () => ({ ok: false, reason: "cancel" }));
    tunnel.start();
    await until(() => last(statuses)?.state === "error", "the cancel error");
    assert.equal(last(statuses)?.error?.code, "cancelled");
    assert.equal(last(statuses)?.error?.message, "Sign-in cancelled.");
    tunnel.stop();
  } finally {
    box.done();
  }
});

test("host key: accept carries on to online, with ssh's host and fingerprint in the prompt", { ...e2e }, async () => {
  const box = makeBox("askpass-hostkey");
  try {
    const asked: AskPrompt[] = [];
    const { tunnel, statuses } = await interactiveTunnel(box, async (prompt) => {
      asked.push(prompt);
      return { ok: true, answer: "yes" };
    });
    tunnel.start();
    await until(() => last(statuses)?.state === "online" || last(statuses)?.state === "error", "online");
    assert.equal(last(statuses)?.state, "online", JSON.stringify(last(statuses)?.error));
    assert.equal(asked[0]?.kind, "hostkey");
    assert.equal(asked[0]?.host, "box");
    assert.equal(asked[0]?.fingerprint, "SHA256:FakeFingerprintUnknown000000000000000000000");
    tunnel.stop();
  } finally {
    box.done();
  }
});

test("host key: reject stops with its own message and no retry", { ...e2e }, async () => {
  const box = makeBox("askpass-hostkey");
  try {
    const { tunnel, statuses } = await interactiveTunnel(box, async () => ({ ok: true, answer: "no" }));
    tunnel.start();
    await until(() => last(statuses)?.state === "error", "the reject error");
    assert.equal(last(statuses)?.error?.code, "host-key-rejected");
    assert.match(last(statuses)?.error?.message ?? "", /didn't accept/);
    assert.equal(box.spawns.length, 1);
    tunnel.stop();
  } finally {
    box.done();
  }
});

test("the secret is in no argv, no env, and no file ssh was given", { ...e2e }, async () => {
  const box = makeBox("askpass-password");
  try {
    const { tunnel, statuses } = await interactiveTunnel(box, async () => ({ ok: true, answer: SECRET }));
    tunnel.start();
    await until(() => last(statuses)?.state === "online" || last(statuses)?.state === "error", "online");
    assert.equal(last(statuses)?.state, "online");
    assert.ok(box.spawns.length >= 1);
    for (const spawned of box.spawns) {
      assert.ok(!JSON.stringify(spawned.args).includes(SECRET), "argv");
      assert.ok(!Object.values(spawned.env).some((v) => typeof v === "string" && v.includes(SECRET)), "env");
    }
    assert.ok(!readFileSync(box.log, "utf8").includes(SECRET), "the fake's recorded argv file");
    assert.ok(!JSON.stringify(statuses).includes(SECRET), "every status the tunnel reported");
    tunnel.stop();
  } finally {
    box.done();
  }
});

test("background reconnect keeps BatchMode=yes: no prompt, no askpass, and a refused credential is Sign in needed", { ...e2e }, async () => {
  const box = makeBox("askpass-password");
  try {
    const asked: AskPrompt[] = [];
    const localPort = await freePort();
    const statuses: TunnelStatus[] = [];
    const tunnel = new Tunnel({
      target: "me@box",
      localPort,
      remotePort: await freePort(),
      bin: box.bin,
      env: box.env,
      auth: "unattended",
      spawnImpl: (command, args, options) => box.spawnImpl(command, args, options),
      onStatus: (status) => statuses.push(status),
    });
    tunnel.start();
    await until(() => last(statuses)?.state === "error", "Sign in needed");
    const error = last(statuses)?.error;
    assert.equal(error?.code, "auth");
    assert.equal(error?.signIn, true);
    assert.equal(error?.message, SIGN_IN_NEEDED);
    assert.equal(asked.length, 0, "nothing was asked");
    assert.ok(box.spawns[0]?.args.includes("BatchMode=yes"));
    assert.equal(box.spawns[0]?.env["SSH_ASKPASS"], undefined, "no askpass in a background run");
    assert.equal(box.spawns[0]?.env["SSH_ASKPASS_REQUIRE"], undefined);
    tunnel.stop();
  } finally {
    box.done();
  }
});

test("an interactive run with no helper on disk fails with its own message and starts nothing", { ...posix }, async () => {
  const box = makeBox("askpass-password");
  try {
    const statuses: TunnelStatus[] = [];
    const tunnel = new Tunnel({
      target: "me@box",
      localPort: await freePort(),
      remotePort: await freePort(),
      bin: box.bin,
      env: box.env,
      auth: "interactive",
      askpass: { helper: path.join(box.root, "missing-helper"), dir: box.askDir, handler: async () => ({ ok: false, reason: "cancel" }) },
      spawnImpl: (command, args, options) => box.spawnImpl(command, args, options),
      onStatus: (status) => statuses.push(status),
    });
    tunnel.start();
    assert.equal(last(statuses)?.state, "error");
    assert.equal(last(statuses)?.error?.code, "askpass-missing");
    assert.equal(box.spawns.length, 0);
  } finally {
    box.done();
  }
});

test("a prompt open when ssh goes away reads 'The server stopped waiting. Try again.', not an auth failure", { ...e2e }, async () => {
  const box = makeBox("askpass-password");
  try {
    const asked: AskPrompt[] = [];
    let sshChild: ChildProcess | undefined;
    const statuses: TunnelStatus[] = [];
    const tunnel = new Tunnel({
      target: "me@box",
      localPort: await freePort(),
      remotePort: await freePort(),
      bin: box.bin,
      env: box.env,
      auth: "interactive",
      askpass: {
        helper: HELPER,
        dir: box.askDir,
        handler: (prompt) => {
          asked.push(prompt);
          return new Promise(() => undefined); // the person does not answer
        },
      },
      spawnImpl: (command, args, options) => (sshChild = box.spawnImpl(command, args, options)),
      onStatus: (status) => statuses.push(status),
    });
    tunnel.start();
    await until(() => asked.length === 1, "the prompt");
    // The ssh process goes away while the prompt is open.
    sshChild?.kill("SIGTERM");
    await until(() => last(statuses)?.state === "error", "the closed prompt");
    assert.equal(last(statuses)?.error?.code, "prompt-closed");
    assert.equal(last(statuses)?.error?.message, "The server stopped waiting. Try again.");
    tunnel.stop();
  } finally {
    box.done();
  }
});

/** An SshHosts on the box, with the askpass helper for interactive runs. `onChange` sees every change. */
function sshHostsFor(box: Box, onOnline: () => void, onChange: (id: string) => void = () => undefined): SshHosts {
  const store = new ServerStore(path.join(box.root, "userData"));
  const hosts: SshHosts = new SshHosts({
    store,
    secrets: new SshSecrets(path.join(box.root, "ssh"), fakeKeyring(true)),
    isFreePort: sliceProbe(3240, 3279),
    tunnel: { bin: box.bin, env: box.env, spawnImpl: (command, args, options) => box.spawnImpl(command, args, options) },
    askpass: { helper: HELPER, dir: box.askDir, platform: "linux" },
    onOnline: () => onOnline(),
    onChange: (id) => onChange(id),
  });
  return hosts;
}

test("a drop after an answered sign-in is an ordinary drop, even after a stray refused request", { ...e2e }, async () => {
  // A scripted ssh child: the test writes its stdout and stderr, and plays the helper itself.
  class ScriptedSsh extends EventEmitter {
    readonly stdin = new PassThrough();
    readonly stdout = new PassThrough();
    readonly stderr = new PassThrough();
    readonly pid = 1;
    exitCode: number | null = null;
    signalCode: NodeJS.Signals | null = null;
    kill(): boolean {
      return true;
    }
  }
  const children: ScriptedSsh[] = [];
  const envs: NodeJS.ProcessEnv[] = [];
  const localPort = await freePort();
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ fsf: true }));
  });
  await new Promise<void>((resolve) => server.listen(localPort, "127.0.0.1", () => resolve()));
  const dir = mkdtempSync(path.join(os.tmpdir(), "ab"));
  const statuses: TunnelStatus[] = [];
  const tunnel = new Tunnel({
    target: "me@box",
    localPort,
    remotePort: 1,
    bin: "ssh",
    auth: "interactive",
    askpass: { helper: HELPER, dir, handler: async () => ({ ok: true, answer: SECRET }) },
    spawnImpl: (_command, _args, options) => {
      const child = new ScriptedSsh();
      children.push(child);
      envs.push(options.env ?? {});
      return child as unknown as ChildProcess;
    },
    onStatus: (status) => statuses.push(status),
  });
  try {
    tunnel.start();
    await until(() => envs.length === 1, "the ssh run");
    const env = envs[0] ?? {};
    const answered = await runHelper("me@box's password: ", env as Record<string, string>);
    assert.equal(answered.stdout, `${SECRET}\n`);
    children[0]?.stdout.write("FSF-STEP hello up\n");
    await until(() => last(statuses)?.state === "online", "online");
    // A stray request with the wrong nonce is refused after the tunnel is online.
    const stray = await runHelper("me@box's password: ", { ...env, FSF_ASKPASS_NONCE: "e".repeat(32) } as Record<string, string>);
    assert.equal(stray.code, 1);
    // Now the connection drops. That is an ordinary drop: a retry is scheduled, and nothing stops.
    children[0]?.stderr.write("Connection to box closed by remote host.\n");
    children[0]?.emit("exit", 255, null);
    children[0]?.emit("close", 255, null);
    await until(() => last(statuses)?.state === "reconnecting", "the reconnect");
    assert.notEqual(last(statuses)?.error?.code, "askpass-failed");
  } finally {
    tunnel.stop();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SshHosts: the open prompt is shown with its kind and text, one answer resolves it, and a stale answer is refused", { ...e2e }, async () => {
  const box = makeBox("askpass-password");
  let online = false;
  const hosts = sshHostsFor(box, () => (online = true));
  try {
    const id = await hosts.addTarget("me@box", await freePort());
    await hosts.connect(id, { activate: true, interactive: true });
    await until(() => hosts.statusOf(id)?.ask !== undefined, "the prompt on the rail");
    const ask = hosts.statusOf(id)?.ask;
    assert.equal(ask?.kind, "password");
    assert.equal(ask?.masked, true);
    assert.equal(ask?.text, ASKPASS_SCENARIOS["askpass-password"]?.prompt);
    assert.equal(hosts.answerAsk("0".repeat(32), SECRET), false, "an id that is not open");
    assert.equal(hosts.answerAsk(ask?.promptId ?? "", "not-the-password"), true);
    assert.equal(hosts.answerAsk(ask?.promptId ?? "", "again"), false, "the answer is used once");
    await until(() => hosts.statusOf(id)?.state === "error", "the wrong password error");
    assert.equal(hosts.statusOf(id)?.error?.detail?.includes("Permission denied"), true);
    assert.equal(online, false);
    assert.equal(hosts.statusOf(id)?.ask, undefined, "no prompt is left open");
  } finally {
    hosts.stopAll();
    box.done();
  }
});

test("SshHosts: a changed host key never opens a prompt, and the error says so", { ...e2e }, async () => {
  const box = makeBox("askpass-hostkey-changed");
  let sawAsk = false;
  const hosts = sshHostsFor(box, () => undefined, (id) => {
    if (hosts.statusOf(id)?.ask) sawAsk = true;
  });
  try {
    const id = await hosts.addTarget("me@box", await freePort());
    await hosts.connect(id, { activate: true, interactive: true });
    await until(() => hosts.statusOf(id)?.state === "error", "the changed-key error");
    assert.equal(sawAsk, false, "no accept was offered");
    assert.match(hosts.statusOf(id)?.error?.message ?? "", /host key has changed/);
  } finally {
    hosts.stopAll();
    box.done();
  }
});

test("SshHosts: Cancel on a host key is a reject", { ...e2e }, async () => {
  const box = makeBox("askpass-hostkey");
  const hosts = sshHostsFor(box, () => undefined);
  try {
    const id = await hosts.addTarget("me@box", await freePort());
    await hosts.connect(id, { activate: true, interactive: true });
    await until(() => hosts.statusOf(id)?.ask !== undefined, "the host key prompt");
    const promptId = hosts.statusOf(id)?.ask?.promptId ?? "";
    assert.equal(hosts.answerAsk(promptId, null), true);
    await until(() => hosts.statusOf(id)?.state === "error", "the reject");
    assert.match(hosts.statusOf(id)?.error?.message ?? "", /didn't accept/);
  } finally {
    hosts.stopAll();
    box.done();
  }
});

test("an answer that is not yes or no is refused for a host key", { ...e2e }, async () => {
  const box = makeBox("askpass-hostkey");
  const hosts = sshHostsFor(box, () => undefined);
  try {
    const id = await hosts.addTarget("me@box", await freePort());
    await hosts.connect(id, { activate: true, interactive: true });
    await until(() => hosts.statusOf(id)?.ask !== undefined, "the host key prompt");
    const promptId = hosts.statusOf(id)?.ask?.promptId ?? "";
    assert.equal(hosts.answerAsk(promptId, "sure"), false);
    assert.equal(hosts.statusOf(id)?.ask?.promptId, promptId, "still open");
    assert.equal(hosts.answerAsk(promptId, "yes"), true);
  } finally {
    hosts.stopAll();
    box.done();
  }
});

test("the passphrase secret is also never in the rail's text", { ...e2e }, async () => {
  const box = makeBox("askpass-passphrase");
  try {
    const { tunnel, statuses } = await interactiveTunnel(box, async () => ({ ok: true, answer: "wrong-phrase" }));
    tunnel.start();
    await until(() => last(statuses)?.state === "error", "the error");
    assert.ok(!JSON.stringify(statuses).includes("wrong-phrase"));
    assert.ok(!JSON.stringify(statuses).includes(PASSPHRASE));
    tunnel.stop();
  } finally {
    box.done();
  }
});
