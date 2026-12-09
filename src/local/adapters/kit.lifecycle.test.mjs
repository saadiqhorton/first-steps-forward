import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { defineAcpAgent, defineCliAgent, lines } from "./kit.mjs";

function hangingChild() {
  return Object.assign(new EventEmitter(), {
    pid: 1,
    exitCode: null,
    signalCode: null,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
}

test("JSONL framing splits only on LF and drops an oversized unterminated record", () => {
  const got = [];
  const dropped = [];
  const stream = lines((line) => got.push(line), {
    maxLine: 20,
    onDropped: (length) => dropped.push(length),
  });
  stream.push('{"t":"a\u2028b"}\n');
  assert.deepEqual(got, ['{"t":"a\u2028b"}']);
  stream.push("x".repeat(30));
  assert.deepEqual(dropped, [30]);
  stream.push('\n{"ok":true}\n');
  assert.deepEqual(got, ['{"t":"a\u2028b"}', '{"ok":true}']);
});

test("a silent CLI still reports it is alive, and abort is not a reported failure", async () => {
  const child = hangingChild();
  const events = [];
  const controller = new AbortController();
  const agent = defineCliAgent({
    id: "silent",
    name: "Silent",
    short: "Silent",
    bin: "silent",
    heartbeatMs: 40,
    command: () => ["silent", []],
    parse: () => [],
  });
  const done = agent.runTurn(
    {
      projectPath: "/tmp",
      prompt: "go",
      session: { id: "s" },
      continuing: false,
      dataDir: "/tmp",
      attachments: [],
      computer: null,
    },
    {
      signal: controller.signal,
      emit: (event) => events.push(event),
      ask: async () => assert.fail("must not ask"),
      spawn: () => child,
    },
  );
  await new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (events.some((event) => event.type === "log" && event.line.includes("heartbeat"))) {
        clearInterval(timer);
        resolve(undefined);
      } else if (Date.now() - start > 2000) {
        clearInterval(timer);
        resolve(undefined);
      }
    }, 10);
  });
  assert.ok(
    events.some((event) => event.type === "log" && JSON.parse(event.line).type === "heartbeat"),
    "heartbeat while the child is silent",
  );
  controller.abort();
  child.exitCode = 0;
  child.emit("close", 0, null);
  assert.deepEqual(await done, { ok: false, reason: "unfinished" });
});

test("a JSONL parse throw is skipped, not a thrown turn", async () => {
  const child = hangingChild();
  const events = [];
  /** @type {(value?: unknown) => void} */
  let spawned = () => {};
  const ready = new Promise((resolve) => {
    spawned = resolve;
  });
  const agent = defineCliAgent({
    id: "thrower",
    name: "Thrower",
    short: "Thrower",
    bin: "thrower",
    heartbeatMs: 0,
    command: () => ["thrower", []],
    parse: (line) => {
      if (line === "null") throw new TypeError("Cannot read properties of null (reading 'type')");
      return [];
    },
  });
  const done = agent.runTurn(
    {
      projectPath: "/tmp",
      prompt: "go",
      session: { id: "s" },
      continuing: false,
      dataDir: "/tmp",
      attachments: [],
      computer: null,
    },
    {
      signal: new AbortController().signal,
      emit: (event) => events.push(event),
      ask: async () => assert.fail("must not ask"),
      spawn: () => {
        spawned();
        return child;
      },
    },
  );
  await ready;
  child.stdout.write("null\n");
  child.exitCode = 0;
  child.emit("close", 0, null);
  assert.deepEqual(await done, { ok: true });
  assert.ok(events.some((event) => event.type === "log" && event.line === "null"));
});

test("heartbeat stops when the turn is aborted even if the child is still alive", async () => {
  const child = hangingChild();
  const events = [];
  const controller = new AbortController();
  const agent = defineCliAgent({
    id: "silent",
    name: "Silent",
    short: "Silent",
    bin: "silent",
    heartbeatMs: 30,
    command: () => ["silent", []],
    parse: () => [],
  });
  const done = agent.runTurn(
    {
      projectPath: "/tmp",
      prompt: "go",
      session: { id: "s" },
      continuing: false,
      dataDir: "/tmp",
      attachments: [],
      computer: null,
    },
    {
      signal: controller.signal,
      emit: (event) => events.push(event),
      ask: async () => assert.fail("must not ask"),
      spawn: () => child,
    },
  );
  await new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (events.some((event) => event.type === "log" && event.line.includes("heartbeat"))) {
        clearInterval(timer);
        resolve(undefined);
      } else if (Date.now() - start > 2000) {
        clearInterval(timer);
        resolve(undefined);
      }
    }, 10);
  });
  const before = events.filter(
    (event) => event.type === "log" && event.line.includes("heartbeat"),
  ).length;
  assert.ok(before > 0, "heartbeat before abort");
  controller.abort();
  await new Promise((resolve) => setTimeout(resolve, 120));
  const after = events.filter(
    (event) => event.type === "log" && event.line.includes("heartbeat"),
  ).length;
  assert.equal(after, before, "no heartbeat after abort while the child is still alive");
  child.exitCode = 0;
  child.emit("close", 0, null);
  assert.deepEqual(await done, { ok: false, reason: "unfinished" });
});

test("ACP child exit mid-prompt is an exit, not unfinished", async () => {
  const agent = defineAcpAgent({
    id: "die",
    name: "Die",
    short: "Die",
    bin: process.execPath,
    installHint: "node",
    modes: { build: ["build"], plan: ["plan"] },
    command: () => [process.execPath, ["-e", "setTimeout(() => process.exit(2), 40)"]],
  });
  const end = await agent.runTurn(
    {
      projectPath: process.cwd(),
      prompt: "go",
      session: { id: "s" },
      continuing: false,
      dataDir: process.cwd(),
      attachments: [],
      computer: null,
    },
    {
      signal: new AbortController().signal,
      emit: () => {},
      ask: async () => ({ outcome: "cancelled" }),
      spawn: (bin, args) => spawn(bin, args, { stdio: ["pipe", "pipe", "pipe"], shell: false }),
    },
  );
  assert.equal(end.ok, false);
  assert.equal(end.reason, "exit");
  assert.equal(end.exit?.code, 2);
});
