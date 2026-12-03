import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LocalAde } from "../main/local-ade.ts";
import { deadPort, startFixture } from "./fixtures/ade-fixture.ts";
import { writeFakeBin } from "./fixtures/fake-ade.ts";

const posix = { skip: process.platform === "win32" };

async function setup(names?: string[], extraEnv: Record<string, string> = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "local-"));
  const bin = writeFakeBin(path.join(root, "bin"), names);
  const port = await deadPort();
  const states: string[] = [];
  const local = new LocalAde({
    port,
    logDir: path.join(root, "logs"),
    env: { PATH: bin, ...extraEnv },
    pollMs: 100,
    readyTimeoutMs: 15_000,
    onChange: (s) => states.push(s.status),
  });
  return { root, port, local, states, done: () => rmSync(root, { recursive: true, force: true }) };
}

test("starts ade from PATH with an argv array, reports running, and stops only its own process", posix, async () => {
  const t = await setup();
  try {
    assert.equal((await t.local.refresh()).status, "stopped");
    const st = await t.local.start();
    assert.equal(st.status, "running");
    assert.equal(st.owned, true);
    assert.equal(st.via, "ade");
    assert.ok(t.states.includes("starting"));
    assert.ok(st.log.some((l) => l.includes(`ade --port ${t.port}`)), st.log.join("\n"));
    const stopped = await t.local.stop();
    assert.equal(stopped.status, "stopped");
    assert.equal((await t.local.refresh()).status, "stopped");
  } finally {
    await t.local.stop();
    t.done();
  }
});

test("ADE already answering: connect instead of starting, and never stop it", posix, async () => {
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

test("no ade on PATH is reported as missing; npx runs only when asked", posix, async () => {
  const t = await setup(["npx"]);
  try {
    const st = await t.local.start();
    assert.equal(st.status, "missing");
    assert.match(st.error ?? "", /isn't installed/);
    const viaNpx = await t.local.start({ useNpx: true });
    assert.equal(viaNpx.status, "running");
    assert.equal(viaNpx.via, "npx");
    assert.ok(viaNpx.log.some((l) => l.includes(`npx -y @dezignerdrugz/ade --port ${t.port}`)), viaNpx.log.join("\n"));
  } finally {
    await t.local.stop();
    t.done();
  }
});

test("a failing ade surfaces its exit code and output", posix, async () => {
  const t = await setup(["ade"], { FAKE_ADE_FAIL: "1" });
  try {
    const st = await t.local.start();
    assert.equal(st.status, "failed");
    assert.equal(st.owned, false);
    assert.match(st.error ?? "", /exited with code 3/);
    assert.ok(st.log.some((l) => l.includes("boom: the fake ADE could not start")), st.log.join("\n"));
  } finally {
    t.done();
  }
});
