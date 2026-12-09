#!/usr/bin/env node
// Replay the agent-traces interrogation payloads against the production modules
// and against fake harness binaries. Isolated HOME. Never binds 3100.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PassThrough } from "node:stream";
import { ensureTestTmp } from "./run-tests.mjs";

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const home = await mkdtemp(path.join(ensureTestTmp(repo), "st-"));
process.env.HOME = home;
process.env.USERPROFILE = home;

const { jsonObject, lines, JSONL_MAX_LINE } = await import("../src/local/jsonl.mjs");
const { pi } = await import("../src/local/adapters/pi.agent.mjs");
const { codex } = await import("../src/local/adapters/codex.agent.mjs");
const { opencode } = await import("../src/local/adapters/opencode.agent.mjs");
const { createRpc } = await import("../src/local/acp.mjs");
const { shrinkLogLine } = await import("../src/local/session-turns.mjs");
const { createSessionLogs } = await import("../src/local/session-logs.mjs");
const { currentActivity, formatLogLine, formatSessionLogs } =
  await import("../src/lib/ade/formatLogs.mjs");
const { groupActivityTurns } = await import("../src/lib/ade/activityTurns.mjs");
const { defineCliAgent } = await import("../src/local/adapters/kit.mjs");

const failures = [];
const check = (title, fn) => {
  try {
    fn();
  } catch (error) {
    failures.push(`${title}: ${error instanceof Error ? error.message : error}`);
  }
};

check("null JSONL is skipped", () => {
  assert.deepEqual(pi.parse("null"), []);
  assert.deepEqual(codex.parse("null"), []);
  assert.deepEqual(opencode.parse("null"), []);
  assert.equal(jsonObject("null"), null);
});

check("malformed JSON is not a fabricated Pi reply", () => {
  assert.deepEqual(pi.parse("{"), []);
  assert.deepEqual(pi.parse("not json"), []);
});

check("non-string text is ignored", () => {
  assert.deepEqual(pi.parse('{"type":"text","text":{"nested":"x"}}'), []);
  assert.deepEqual(opencode.parse('{"type":"text","part":{"text":{"nested":"x"}}}'), []);
});

check("OpenCode split chunks continue one reply", () => {
  const turn = {};
  assert.equal(
    opencode.parse(JSON.stringify({ type: "text", part: { text: "Hel" } }), turn)[0].continues,
    undefined,
  );
  assert.equal(
    opencode.parse(JSON.stringify({ type: "text", part: { text: "lo" } }), turn)[0].continues,
    true,
  );
});

check("shrinkLogLine stays JSON for a wide object", () => {
  const raw = JSON.stringify(
    Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`k${i}`, "x".repeat(400)])),
  );
  JSON.parse(shrinkLogLine(raw));
});

check("Pi read results do not dump file contents", () => {
  const row = formatLogLine(
    JSON.stringify({
      type: "tool_execution_end",
      toolName: "read",
      result: { content: [{ type: "text", text: "export const secret = 'PASSWORD';\n" }] },
      isError: false,
    }),
  );
  assert.ok(!String(row?.body).includes("PASSWORD"));
  assert.match(row?.summary ?? "", /line/);
});

check("Codex reasoning live phrase is Thinking", () => {
  assert.equal(
    currentActivity([
      JSON.stringify({ type: "thread.started" }),
      JSON.stringify({ type: "item.completed", item: { type: "reasoning", text: "x" } }),
    ]),
    "Thinking",
  );
});

check("Stop clears Thinking", () => {
  assert.equal(
    currentActivity([
      JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "thinking_delta" } }),
      "Stopped by user. Existing worktree changes are kept.",
    ]),
    "Stopped",
  );
});

check("failed tools keep the error line", () => {
  const [turn] = groupActivityTurns(
    formatSessionLogs([
      "Context manifest: 1 candidate files, tools: bash",
      JSON.stringify({
        type: "tool_use",
        part: {
          callID: "c",
          tool: "bash",
          state: { status: "error", input: { command: "cat x" }, error: "ENOENT: x" },
        },
      }),
    ]),
  );
  assert.equal(turn.items[0].reason, "ENOENT: x");
});

const logsDir = path.join(home, "session-logs");
const logs = createSessionLogs(logsDir);
await logs.append("s", "good");
const { writeFile: write, readFile } = await import("node:fs/promises");
const file = path.join(logsDir, "s.jsonl");
await write(file, `${await readFile(file, "utf8")}NOT-JSON\n`);
const fresh = createSessionLogs(logsDir);
const recovered = await fresh.read("s");
check("corrupt JSONL does not take the whole log", () => {
  assert.equal(recovered.lines[0].text, "good");
});

const dropped = [];
const framed = [];
const stream = lines((line) => framed.push(line), {
  maxLine: JSONL_MAX_LINE,
  onDropped: (n) => dropped.push(n),
});
stream.push("y".repeat(JSONL_MAX_LINE + 10));
check("kit lines drops an oversized unterminated record", () => {
  assert.ok(dropped[0] > JSONL_MAX_LINE);
  assert.deepEqual(framed, []);
});

const rpcInvalid = [];
const rpcNotices = [];
const input = new PassThrough();
const output = new PassThrough();
createRpc(input, output, {
  onRequest: async () => ({}),
  onNotification: (method) => rpcNotices.push(method),
  onInvalid: (line) => rpcInvalid.push(line),
});
input.write("z".repeat(JSONL_MAX_LINE + 20));
await new Promise((r) => setImmediate(r));
check("ACP createRpc drops an oversized unterminated record", () => {
  assert.match(rpcInvalid[0] ?? "", /dropped/);
});
input.write('\n{"jsonrpc":"2.0","method":"session/update"}');
input.end();
await new Promise((r) => setImmediate(r));
await new Promise((r) => setImmediate(r));
check("ACP createRpc flushes the last line", () => {
  assert.ok(rpcNotices.includes("session/update"));
});

const fake = path.join(home, "fake-harness.mjs");
await writeFile(
  fake,
  `process.stdout.write("null\\n");
process.stdout.write("{not json\\n");
process.stdout.write(JSON.stringify({ type: "text", text: { nested: "x" } }) + "\\n");
process.stdout.write(JSON.stringify({ type: "text", text: "ok" }) + "\\n");
process.exit(0);
`,
);
const child = spawn(process.execPath, [fake], { stdio: ["ignore", "pipe", "pipe"] });
const events = [];
const agent = defineCliAgent({
  id: "fake",
  name: "Fake",
  short: "Fake",
  bin: process.execPath,
  heartbeatMs: 0,
  command: () => [process.execPath, [fake]],
  parse: (line) => pi.parse(line),
});
const end = await agent.runTurn(
  {
    projectPath: home,
    prompt: "go",
    session: { id: "s" },
    continuing: false,
    dataDir: home,
    attachments: [],
    computer: null,
  },
  {
    signal: new AbortController().signal,
    emit: (event) => events.push(event),
    ask: async () => {
      throw new Error("must not ask");
    },
    spawn: () => child,
  },
);
check("fake harness malformed stream does not throw the turn", () => {
  assert.equal(end.ok, true);
  assert.ok(events.some((event) => event.type === "text" && event.text === "ok"));
  assert.ok(
    !events.some((event) => event.type === "text" && String(event.text).includes("nested")),
  );
});

await rm(home, { recursive: true, force: true });

if (failures.length) {
  console.error(`stress-traces: ${failures.length} failed`);
  for (const line of failures) console.error(`  - ${line}`);
  process.exit(1);
}
console.log("stress-traces: all scenarios passed");
