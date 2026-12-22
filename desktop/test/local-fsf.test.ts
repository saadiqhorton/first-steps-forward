import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LocalFsf, spawnOptionsFor, type LocalFsfOptions } from "../main/local-fsf.ts";
import type { StopOwnerResult } from "../main/port-owner.ts";
import { deadPort, startFixture } from "./fixtures/fsf-fixture.ts";
import { writeFakeBin } from "./fixtures/fake-fsf.ts";

const posix = { skip: process.platform === "win32" };

async function setup(names?: string[], extraEnv: Record<string, string> = {}, extra: Partial<LocalFsfOptions> = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "local-"));
  const bin = writeFakeBin(path.join(root, "bin"), names);
  const port = await deadPort();
  const states: string[] = [];
  const local = new LocalFsf({
    port,
    logDir: path.join(root, "logs"),
    env: { PATH: bin, ...extraEnv },
    pollMs: 100,
    readyTimeoutMs: 15_000,
    onChange: (s) => states.push(s.status),
    ...extra,
  });
  return { root, port, local, states, done: () => rmSync(root, { recursive: true, force: true }) };
}

test("starts fsf from PATH with an argv array, reports running, and stops only its own process", posix, async () => {
  const t = await setup();
  try {
    assert.equal((await t.local.refresh()).status, "stopped");
    const st = await t.local.start();
    assert.equal(st.status, "running");
    assert.equal(st.owned, true);
    assert.equal(st.via, "fsf");
    assert.ok(t.states.includes("starting"));
    assert.ok(st.log.some((l) => l.includes(`fsf --port ${t.port}`)), st.log.join("\n"));
    const stopped = await t.local.stop();
    assert.equal(stopped.status, "stopped");
    assert.equal((await t.local.refresh()).status, "stopped");
  } finally {
    await t.local.stop();
    t.done();
  }
});

test("FSF already answering: connect instead of starting, and never stop it", posix, async () => {
  const t = await setup();
  const fx = await startFixture({ port: t.port, name: "already" });
  try {
    const st = await t.local.start();
    assert.equal(st.status, "running");
    assert.equal(st.owned, false);
    assert.ok(!t.states.includes("starting"));
    await t.local.stop();
    assert.equal((await t.local.refresh()).status, "running");
  } finally {
    await fx.close();
    t.done();
  }
});

test("no fsf on PATH is reported as missing; npx runs only when asked", posix, async () => {
  const t = await setup(["npx"]);
  try {
    const st = await t.local.start();
    assert.equal(st.status, "missing");
    assert.match(st.error ?? "", /isn't installed/);
    const viaNpx = await t.local.start({ useNpx: true });
    assert.equal(viaNpx.status, "running");
    assert.equal(viaNpx.via, "npx");
    // Always @latest: without a tag npx may start the old copy it cached.
    assert.ok(viaNpx.log.some((l) => l.includes(`npx -y @dezignerdrugz/first-steps-forward@latest --port ${t.port}`)), viaNpx.log.join("\n"));
  } finally {
    await t.local.stop();
    t.done();
  }
});

test("after a run via npx, the log names npx and a later start without fsf says so", posix, async () => {
  const t = await setup(["npx"]);
  try {
    const first = await t.local.start();
    assert.equal(first.status, "missing");
    assert.equal(first.error, "`fsf` isn't installed on this computer (not found on PATH).");
    const viaNpx = await t.local.start({ useNpx: true });
    assert.equal(viaNpx.status, "running");
    assert.equal(viaNpx.log[0], `$ npx -y @dezignerdrugz/first-steps-forward@latest --port ${t.port}`);
    await t.local.stop();
    const again = await t.local.start();
    assert.equal(again.status, "missing");
    assert.ok((again.error ?? "").endsWith("FSF Desktop ran it with npx last time."), again.error ?? "");
  } finally {
    await t.local.stop();
    t.done();
  }
});

test("a long npx run that pushed the command line out of the tail still reads as an npx run", posix, async () => {
  const t = await setup(["npx"]);
  try {
    const first = await t.local.start();
    assert.equal(first.status, "missing");
    assert.equal(first.error, "`fsf` isn't installed on this computer (not found on PATH).");
    const viaNpx = await t.local.start({ useNpx: true });
    assert.equal(viaNpx.status, "running");
    await t.local.stop();
    appendFileSync(t.local.logFile, Array.from({ length: 500 }, (_, n) => `line ${n}`).join("\n") + "\n");
    const again = await t.local.start();
    assert.equal(again.status, "missing");
    assert.ok((again.error ?? "").endsWith("FSF Desktop ran it with npx last time."), again.error ?? "");
  } finally {
    await t.local.stop();
    t.done();
  }
});

test("a failing fsf surfaces its exit code and output", posix, async () => {
  const t = await setup(["fsf"], { FAKE_FSF_FAIL: "1" });
  try {
    const st = await t.local.start();
    assert.equal(st.status, "failed");
    assert.equal(st.owned, false);
    assert.match(st.error ?? "", /exited with code 3/);
    assert.ok(st.log.some((l) => l.includes("boom: the fake FSF could not start")), st.log.join("\n"));
  } finally {
    t.done();
  }
});

test("an FSF started elsewhere is asked to stop (POST /api/shutdown); agents working asks first", async () => {
  const t = await setup([], {}, { stopTimeoutMs: 5000 });
  const fx = await startFixture({ port: t.port, name: "elsewhere", hello: true, shutdown: { working: 2 } });
  try {
    assert.equal((await t.local.refresh()).status, "running");
    assert.equal(t.local.state.owned, false);
    const busy = await t.local.stopAny();
    assert.deepEqual(busy, { ok: false, kind: "busy", working: 2, message: "2 agents are working. Stopping FSF stops them." });
    assert.equal((await t.local.refresh()).status, "running", "nothing stopped without the person's yes");
    const forced = await t.local.stopAny({ force: true });
    assert.deepEqual(forced, { ok: true });
    assert.deepEqual(fx.shutdownRequests, [{ force: false }, { force: true }]);
    assert.equal(t.local.state.status, "stopped");
    assert.equal(t.local.state.error, null);
  } finally {
    await fx.close().catch(() => undefined);
    t.done();
  }
});

test("an FSF too old for the route is stopped through its verified process; a refusal is shown, not hidden", async () => {
  const calls: number[] = [];
  let answer: (fx: { close(): Promise<void> }) => Promise<StopOwnerResult> = async () => ({ ok: false, message: "Port is used by `vite`, which isn't FSF, so FSF Desktop left it alone." });
  let fx = null as Awaited<ReturnType<typeof startFixture>> | null;
  const t = await setup([], {}, {
    stopTimeoutMs: 3000,
    stopPortOwner: async (port) => {
      calls.push(port);
      return answer(fx!);
    },
  });
  fx = await startFixture({ port: t.port, name: "old", hello: true });
  try {
    await t.local.refresh();
    const refused = await t.local.stopAny();
    assert.equal(refused.ok, false);
    assert.match((refused as { message: string }).message, /isn't FSF/);
    assert.match(t.local.state.error ?? "", /isn't FSF/);
    assert.equal((await t.local.refresh()).status, "running");
    answer = async (f) => {
      await f.close();
      return { ok: true, pid: 1 };
    };
    assert.deepEqual(await t.local.stopAny(), { ok: true });
    assert.deepEqual(calls, [t.port, t.port]);
    assert.equal(t.local.state.status, "stopped");
    assert.equal(t.local.state.error, null);
  } finally {
    await fx.close().catch(() => undefined);
    t.done();
  }
});

test("a stop that the server accepts but never carries out is reported after the timeout", async () => {
  const t = await setup([], {}, { stopTimeoutMs: 600, stopPortOwner: async () => ({ ok: true, pid: 1 }) });
  const fx = await startFixture({ port: t.port, name: "stubborn", hello: true });
  try {
    await t.local.refresh();
    const r = await t.local.stopAny();
    assert.equal(r.ok, false);
    assert.match((r as { message: string }).message, /still answers on localhost:\d+ 1 seconds after/);
  } finally {
    await fx.close();
    t.done();
  }
});

test("Stop with nothing running is fine and changes nothing", async () => {
  const t = await setup([]);
  try {
    assert.deepEqual(await t.local.stopAny(), { ok: true });
    assert.equal(t.local.state.status, "stopped");
  } finally {
    t.done();
  }
});

test("spawn options: no console window on Windows (not detached), process group elsewhere", () => {
  const env = { PATH: "x" };
  assert.deepEqual(spawnOptionsFor("win32", env, 7), { env, detached: false, windowsHide: true, stdio: ["ignore", 7, 7] });
  for (const platform of ["linux", "darwin"] as const)
    assert.deepEqual(spawnOptionsFor(platform, env, 7), { env, detached: true, windowsHide: true, stdio: ["ignore", 7, 7] });
});

test("the Output tail follows FSF while it runs, and stops being polled after stop()", posix, async () => {
  const t = await setup(["fsf"], { FAKE_FSF_LATER: "later: said after ready" }, { tailMs: 50 });
  try {
    const st = await t.local.start();
    assert.equal(st.status, "running");
    assert.equal(st.logFrom, "here");
    assert.ok(!st.log.some((l) => l.includes("later:")), "not written yet when it became ready");
    const deadline = Date.now() + 5000;
    while (!t.local.state.log.some((l) => l.includes("later: said after ready")) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    assert.ok(t.local.state.log.some((l) => l.includes("later: said after ready")), t.local.state.log.join("\n"));
    await t.local.stop();
    const seen = t.states.length;
    appendFileSync(t.local.logFile, "after stop\n");
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(t.states.length, seen, "no pushes once stopped");
    assert.ok(!t.local.state.log.includes("after stop"));
  } finally {
    await t.local.stop();
    t.done();
  }
});

test("the tail keeps the last 200 lines of a big log, ANSI removed, reading only its end", async () => {
  const t = await setup([]);
  try {
    mkdirSync(path.dirname(t.local.logFile), { recursive: true });
    const lines = Array.from({ length: 50_000 }, (_, i) => `\u001b[32mline ${i}\u001b[0m`);
    writeFileSync(t.local.logFile, lines.join("\n") + "\n");
    const st = await t.local.refresh();
    assert.equal(st.log.length, 200);
    assert.equal(st.log.at(-1), "line 49999");
    assert.equal(st.log[0], "line 49800");
    assert.equal(st.logFrom, "earlier", "not started by this app: labelled as an earlier run");
  } finally {
    t.done();
  }
});
