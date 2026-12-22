// The tunnel supervisor with a fake clock and fake ssh children (no process, no network). Backoff, the
// healthy reset, the no-retry failures, the install answer, the own-pid kill and the port choice.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { ChildProcess } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { NoFreeLocalPortError, LOCAL_PORT_MAX, LOCAL_PORT_MIN } from "../main/ssh/ports.ts";
import {
  backoffDelay,
  chooseLocalPort,
  HEALTH_INTERVAL_MS,
  HEALTHY_RESET_MS,
  HELLO_POLL_MS,
  Tunnel,
  type TunnelStatus,
} from "../main/ssh/tunnel.ts";

/** Timers that only move when the test says so. */
function fakeClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; ms: number; fn: () => void }>();
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => {
      const id = ++seq;
      timers.set(id, { at: now + ms, ms, fn });
      return id;
    },
    clearTimeout: (handle: unknown) => {
      timers.delete(handle as number);
    },
    /** The delays of the timers still waiting, for "no retry was scheduled" checks. */
    pending: () => [...timers.values()].map((t) => t.ms),
    /** Fires due timers in order, yielding after each, so promise callbacks scheduled by a timer run before the next. */
    async run(ms: number) {
      const end = now + ms;
      for (;;) {
        let next: [number, { at: number; ms: number; fn: () => void }] | undefined;
        for (const entry of timers) if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry;
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
        await tick();
      }
      now = end;
      await tick();
    },
  };
}

/** A fake ssh child: stdout and stderr are streams the test writes, stdin is recorded. */
class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly written: string[] = [];
  killed = 0;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;

  readonly pid: number;

  constructor(pid: number) {
    super();
    this.pid = pid;
    this.stdin.on("data", (chunk: Buffer) => this.written.push(chunk.toString("utf8")));
  }

  kill(): boolean {
    this.killed += 1;
    return true;
  }

  say(line: string) {
    this.stdout.write(`${line}\n`);
  }

  /** Writes stderr, lets the stream deliver it, then ends the process as ssh would. */
  async end(code: number | null, stderr = "", signal: NodeJS.Signals | null = null) {
    if (stderr) this.stderr.write(stderr);
    await tick();
    this.exitCode = code;
    this.signalCode = signal;
    this.emit("exit", code, signal);
    this.stdout.end();
    this.stderr.end();
    this.emit("close", code, signal);
  }
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The fake spawn: records every child and its argv, so a test can drive any of them. */
function fakeSpawn(firstPid = 5000) {
  const children: FakeChild[] = [];
  const argvs: string[][] = [];
  let pid = firstPid;
  const spawnImpl = (_command: string, args: readonly string[]) => {
    const child = new FakeChild(pid++);
    children.push(child);
    argvs.push([...args]);
    return child as unknown as ChildProcess;
  };
  return { children, argvs, spawnImpl };
}

const REFUSED = "ssh: connect to host box port 22: Connection refused\n";

function tunnelWith(clock: ReturnType<typeof fakeClock>, spawn: ReturnType<typeof fakeSpawn>, extra: { healthy?: { value: boolean } } = {}) {
  const statuses: TunnelStatus[] = [];
  const healthy = extra.healthy ?? { value: false };
  const tunnel = new Tunnel({
    target: "me@box",
    localPort: 3210,
    remotePort: 7700,
    bin: "/fake/ssh",
    spawnImpl: spawn.spawnImpl,
    checkHello: async () => healthy.value,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    onStatus: (status) => statuses.push(status),
  });
  return { tunnel, statuses, healthy };
}

/** The delay of every reconnect the tunnel scheduled, in order. */
const retryDelays = (statuses: TunnelStatus[]) => statuses.filter((s) => s.state === "reconnecting").map((s) => s.retryInMs);

test("backoff runs 1, 2, 4, 8, 16, 30, 30 s, capped at 30 s", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const { tunnel, statuses } = tunnelWith(clock, spawn);
  tunnel.start();
  for (let i = 0; i < 7; i++) {
    const child = spawn.children.at(-1) as FakeChild;
    await child.end(255, REFUSED);
    await clock.run(backoffDelay(i));
  }
  assert.deepEqual(retryDelays(statuses), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  assert.equal(spawn.children.length, 8, "one new ssh per retry");
  tunnel.stop();
});

test("the backoff resets after 60 s of healthy time", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const { tunnel, statuses, healthy } = tunnelWith(clock, spawn);
  tunnel.start();
  await (spawn.children.at(-1) as FakeChild).end(255, REFUSED);
  await clock.run(1000);
  await (spawn.children.at(-1) as FakeChild).end(255, REFUSED);
  await clock.run(2000);
  // Third connection comes up and stays up for the full healthy window.
  const third = spawn.children.at(-1) as FakeChild;
  healthy.value = true;
  third.say("FSF-STEP hello up");
  await tick();
  await clock.run(HELLO_POLL_MS);
  assert.equal(statuses.at(-1)?.state, "online");
  await clock.run(HEALTHY_RESET_MS);
  await third.end(255, REFUSED);
  assert.deepEqual(retryDelays(statuses), [1000, 2000, 1000], "healthy for 60 s: back to 1 s");
  tunnel.stop();
});

test("a connection healthy for less than 60 s does not reset the backoff", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const { tunnel, statuses, healthy } = tunnelWith(clock, spawn);
  tunnel.start();
  await (spawn.children.at(-1) as FakeChild).end(255, REFUSED);
  await clock.run(1000);
  await (spawn.children.at(-1) as FakeChild).end(255, REFUSED);
  await clock.run(2000);
  const third = spawn.children.at(-1) as FakeChild;
  healthy.value = true;
  third.say("FSF-STEP hello up");
  await tick();
  await clock.run(HELLO_POLL_MS);
  await clock.run(HEALTHY_RESET_MS - HEALTH_INTERVAL_MS);
  assert.equal(statuses.at(-1)?.state, "online");
  await third.end(255, REFUSED);
  assert.deepEqual(retryDelays(statuses), [1000, 2000, 4000]);
  tunnel.stop();
});

test("a live ssh process is not up until the port answers /api/hello", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const { tunnel, statuses, healthy } = tunnelWith(clock, spawn);
  tunnel.start();
  const child = spawn.children[0] as FakeChild;
  child.say("FSF-STEP hello up");
  await tick();
  await clock.run(HELLO_POLL_MS * 4);
  assert.equal(statuses.at(-1)?.state, "starting", "hello not answering through the tunnel yet");
  healthy.value = true;
  await clock.run(HELLO_POLL_MS);
  assert.equal(statuses.at(-1)?.state, "online");
  tunnel.stop();
});

test("two health misses while the process is alive restart it", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const { tunnel, statuses, healthy } = tunnelWith(clock, spawn);
  tunnel.start();
  const child = spawn.children[0] as FakeChild;
  healthy.value = true;
  child.say("FSF-STEP hello up");
  await tick();
  await clock.run(HELLO_POLL_MS);
  assert.equal(statuses.at(-1)?.state, "online");
  healthy.value = false;
  await clock.run(HEALTH_INTERVAL_MS * 2);
  assert.equal(child.killed, 1, "the tunnel asked its own child to exit");
  await child.end(null, "", "SIGTERM");
  assert.equal(statuses.at(-1)?.state, "reconnecting");
  tunnel.stop();
});

for (const [name, stderr, code] of [
  ["auth", "user@box: Permission denied (publickey).\n", "auth"],
  [
    "host key unknown",
    "The authenticity of host 'box (192.0.2.10)' can't be established.\nHost key verification failed.\n",
    "host-key-unknown",
  ],
  [
    "host key changed",
    "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.\n",
    "host-key-changed",
  ],
] as const) {
  test(`${name} failure stops: an error with Retry, and no retry is scheduled`, async () => {
    const clock = fakeClock();
    const spawn = fakeSpawn();
    const { tunnel, statuses } = tunnelWith(clock, spawn);
    tunnel.start();
    await (spawn.children[0] as FakeChild).end(255, stderr);
    await clock.run(10 * 60_000);
    assert.equal(spawn.children.length, 1, "no retry");
    assert.equal(statuses.at(-1)?.state, "error");
    assert.equal(statuses.at(-1)?.error?.code, code);
    tunnel.retry();
    assert.equal(spawn.children.length, 2, "Retry starts a new connection");
    tunnel.stop();
  });
}

test("a final failure marker arriving after exit is read before the session is classified", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const { tunnel, statuses } = tunnelWith(clock, spawn);
  tunnel.start();
  const child = spawn.children[0] as FakeChild;
  child.emit("exit", 1, null);
  child.say("FSF-FAIL no-node");
  await tick();
  await clock.run(250);
  assert.equal(statuses.at(-1)?.state, "error");
  assert.equal(statuses.at(-1)?.error?.code, "no-node");
  tunnel.stop();
});

test("no node stops with an error, and the script's FSF-FAIL line is the cause", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const { tunnel, statuses } = tunnelWith(clock, spawn);
  tunnel.start();
  const child = spawn.children[0] as FakeChild;
  child.say("FSF-FAIL no-node");
  await tick();
  await child.end(1);
  await clock.run(10 * 60_000);
  assert.equal(spawn.children.length, 1, "no retry for no-node");
  assert.equal(statuses.at(-1)?.error?.code, "no-node");
  assert.match(statuses.at(-1)?.error?.message ?? "", /Node\.js isn't on PATH on box/);
  tunnel.stop();
});

test("an ordinary drop is retried, not shown as an error", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const { tunnel, statuses } = tunnelWith(clock, spawn);
  tunnel.start();
  await (spawn.children[0] as FakeChild).end(255, REFUSED);
  assert.equal(statuses.at(-1)?.state, "reconnecting");
  assert.equal(statuses.at(-1)?.error?.code, "refused");
  await clock.run(1000);
  assert.equal(spawn.children.length, 2);
  tunnel.stop();
});

test("an unattended auth failure after an interactive run asks for sign-in", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const dir = mkdtempSync(path.join(os.tmpdir(), "ssh-tunnel-askpass-"));
  const statuses: TunnelStatus[] = [];
  const tunnel = new Tunnel({
    target: "me@box",
    localPort: 3210,
    remotePort: 7700,
    bin: "/fake/ssh",
    spawnImpl: spawn.spawnImpl,
    auth: "interactive",
    askpass: { helper: process.execPath, dir, handler: async () => ({ ok: true, answer: "fake-password" }) },
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    onStatus: (status) => statuses.push(status),
  });
  try {
    tunnel.start();
    await (spawn.children[0] as FakeChild).end(255, REFUSED);
    await clock.run(1000);
    assert.ok(spawn.argvs[1]?.includes("BatchMode=yes"), "reconnect is unattended");
    await (spawn.children[1] as FakeChild).end(255, "me@box: Permission denied (publickey).\n");
    assert.equal(statuses.at(-1)?.state, "error");
    assert.equal(statuses.at(-1)?.error?.signIn, true);
    assert.match(statuses.at(-1)?.error?.message ?? "", /Sign in needed/);
  } finally {
    tunnel.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the install answer writes one line, only while the question is open", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const { tunnel, statuses } = tunnelWith(clock, spawn);
  tunnel.start();
  const child = spawn.children[0] as FakeChild;
  assert.equal(tunnel.answer(true), false, "no question yet, so nothing is written");
  child.say("FSF-STEP node ok v22.14.0");
  child.say("FSF-ASK install");
  await tick();
  const asking = statuses.at(-1);
  assert.equal(asking?.state, "installing");
  assert.equal(asking?.install?.title, "Install FSF on me@box?");
  assert.equal(tunnel.answer(true), true);
  assert.equal(tunnel.answer(false), false, "a second answer is refused");
  assert.deepEqual(child.written, ["install\n"]);
  tunnel.stop();
});

test("skip writes skip, and the session then ends with install-declined", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const { tunnel, statuses } = tunnelWith(clock, spawn);
  tunnel.start();
  const child = spawn.children[0] as FakeChild;
  child.say("FSF-ASK install");
  await tick();
  assert.equal(tunnel.answer(false), true);
  assert.deepEqual(child.written, ["skip\n"]);
  child.say("FSF-FAIL install-declined");
  await tick();
  await child.end(1);
  assert.equal(statuses.at(-1)?.error?.code, "install-declined");
  tunnel.stop();
});

test("an old Node is stopped before the install question, and its child is killed", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const { tunnel, statuses } = tunnelWith(clock, spawn);
  tunnel.start();
  const child = spawn.children[0] as FakeChild;
  child.say("FSF-STEP node ok v20.11.0");
  child.say("FSF-ASK install");
  await tick();
  assert.equal(child.killed, 1);
  assert.equal(statuses.some((s) => s.state === "installing"), false, "no question for an old Node");
  await child.end(1);
  assert.equal(statuses.at(-1)?.error?.code, "old-node");
  await clock.run(10 * 60_000);
  assert.equal(spawn.children.length, 1);
  tunnel.stop();
});

test("stop kills only the ssh children this tunnel started, and cancels a pending retry", async () => {
  const clock = fakeClock();
  const mine = fakeSpawn(5000);
  const other = fakeSpawn(6000);
  const a = tunnelWith(clock, mine);
  const b = tunnelWith(clock, other);
  a.tunnel.start();
  b.tunnel.start();
  const myChild = mine.children[0] as FakeChild;
  const otherChild = other.children[0] as FakeChild;
  a.tunnel.stop();
  assert.equal(myChild.killed, 1, "its own child was stopped");
  assert.equal(otherChild.killed, 0, "another tunnel's child was not touched");
  assert.deepEqual(a.tunnel.pids, [5000]);
  b.tunnel.stop();
  assert.equal(otherChild.killed, 1);

  // A stop during a retry wait cancels the retry.
  const clock2 = fakeClock();
  const spawn2 = fakeSpawn(7000);
  const c = tunnelWith(clock2, spawn2);
  c.tunnel.start();
  await (spawn2.children[0] as FakeChild).end(255, REFUSED);
  assert.deepEqual(clock2.pending(), [1000]);
  c.tunnel.stop();
  assert.deepEqual(clock2.pending(), []);
  await clock2.run(60_000);
  assert.equal(spawn2.children.length, 1);
  assert.equal(c.statuses.at(-1)?.state, "offline");
});

test("the local port: a saved port held by something else is replaced, and an own tunnel keeps it", async () => {
  const saved = LOCAL_PORT_MIN + 7;
  const held = new Set<number>([saved]);
  const isFreePort = async (port: number) => !held.has(port);

  const changed = await chooseLocalPort(saved, { isOwnTunnel: () => false, isFreePort });
  assert.equal(changed.changed, true);
  assert.notEqual(changed.port, saved, "a port held by another program is never forwarded onto");
  assert.ok(changed.port >= LOCAL_PORT_MIN && changed.port <= LOCAL_PORT_MAX);
  assert.equal(changed.port, LOCAL_PORT_MIN, "the first free port in the range");

  const own = await chooseLocalPort(saved, { isOwnTunnel: (port) => port === saved, isFreePort });
  assert.deepEqual(own, { port: saved, changed: false });

  const everyPortHeld = async () => false;
  await assert.rejects(chooseLocalPort(saved, { isOwnTunnel: () => false, isFreePort: everyPortHeld }), NoFreeLocalPortError);
});

test("the port choice is what the ssh run forwards onto", async () => {
  const clock = fakeClock();
  const spawn = fakeSpawn();
  const choice = await chooseLocalPort(LOCAL_PORT_MIN + 3, {
    isOwnTunnel: () => false,
    isFreePort: async (port) => port !== LOCAL_PORT_MIN + 3,
  });
  const statuses: TunnelStatus[] = [];
  const tunnel = new Tunnel({
    target: "me@box",
    localPort: choice.port,
    remotePort: 7700,
    bin: "/fake/ssh",
    spawnImpl: spawn.spawnImpl,
    checkHello: async () => false,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    onStatus: (s) => statuses.push(s),
  });
  tunnel.start();
  assert.ok(spawn.argvs[0]?.includes(`127.0.0.1:${choice.port}:127.0.0.1:7700`));
  tunnel.stop();
});
