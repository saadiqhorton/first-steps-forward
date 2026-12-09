import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { defineCliAgent, lines } from "./kit.mjs";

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
