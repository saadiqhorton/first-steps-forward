// Per-harness steer: native inject when the CLI/protocol can, honest interrupt
// otherwise. Queue edit/remove/cancel lives in session-turns.delivery.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { runAcpTurn, ACP_STEER_METHOD, acpSteeringAdvertised } from "./acp.mjs";
import { adapters } from "./adapters/index.mjs";
import { runPiRpcTurn } from "./adapters/pi-rpc.mjs";
import { pi } from "./adapters/pi.agent.mjs";
import { STEER_INTERRUPT, STEER_NATIVE } from "./harness-delivery.mjs";
import { floodStdin, killForStdinEpipe, spawnPipedModule } from "./piped-child.test-helper.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dir = mkdtempSync(path.join(os.tmpdir(), "ade-steer-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

async function until(check, label = "condition") {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await wait(10);
  }
  assert.fail(`timed out waiting for ${label}`);
}

function closeChild(child, code = 0) {
  if (child.exitCode !== null) return;
  child.exitCode = code;
  setImmediate(() => child.emit("close", code, null));
}

/** JSONL (not JSON-RPC) child for Pi RPC commands. */
function piRpcChild(seen, { hang = false } = {}) {
  const child = Object.assign(new EventEmitter(), {
    pid: 1,
    exitCode: null,
    signalCode: null,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  const send = (message) => child.stdout.write(`${JSON.stringify(message)}\n`);
  child.stdin.on("data", (data) => {
    for (const line of data.toString().split("\n").filter(Boolean)) {
      const command = JSON.parse(line);
      seen.commands.push(command);
      if (command.type === "prompt") {
        send({
          type: "response",
          id: command.id,
          command: "prompt",
          success: true,
          data: { disposition: "started" },
        });
        send({
          type: "message_end",
          message: { role: "assistant", content: [{ type: "text", text: "Working." }] },
        });
        if (!hang) {
          send({ type: "agent_settled", aborted: false });
          closeChild(child);
        }
      } else if (command.type === "steer") {
        send({
          type: "response",
          id: command.id,
          command: "steer",
          success: true,
          data: { disposition: "queued" },
        });
        send({
          type: "message_end",
          message: { role: "assistant", content: [{ type: "text", text: command.message }] },
        });
        send({ type: "agent_settled", aborted: false });
        closeChild(child);
      } else if (command.type === "clear_queue" || command.type === "abort") {
        send({ type: "response", id: command.id, command: command.type, success: true });
        if (command.type === "abort") {
          send({ type: "agent_settled", aborted: true });
          closeChild(child);
        }
      }
    }
  });
  child.stdin.on("finish", () => closeChild(child));
  return child;
}

/** JSON-RPC child: `answer` returns a result or "exit". */
function rpcChild(answer) {
  const child = Object.assign(new EventEmitter(), {
    pid: 1,
    exitCode: null,
    signalCode: null,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  const send = (message) => child.stdout.write(`${JSON.stringify(message)}\n`);
  child.stdin.on("data", async (data) => {
    for (const line of data.toString().split("\n").filter(Boolean)) {
      const { id, method, params } = JSON.parse(line);
      const reply = await answer(method, params, send);
      if (reply === "exit") {
        closeChild(child, 2);
        return;
      }
      if (id === undefined || !method) continue;
      send({ id, result: reply ?? {} });
    }
  });
  child.stdin.on("finish", () => closeChild(child));
  return child;
}

async function adapterTurn(adapter, input, child, on = {}) {
  const events = [];
  let control;
  const bound = new Promise((resolve) => {
    on._bound = resolve;
  });
  const end = adapter.runTurn(
    {
      projectPath: dir,
      prompt: "go",
      session: { id: "s" },
      continuing: false,
      dataDir: dir,
      attachments: [],
      computer: null,
      connectors: [],
      ...input,
    },
    {
      signal: on.signal ?? new AbortController().signal,
      emit: (event) => events.push(event),
      ask: async () => ({ outcome: "cancelled" }),
      spawn() {
        return child;
      },
      bind(next) {
        control = next;
        on._bound?.(next);
      },
    },
  );
  return { end, events, bound, control: () => control };
}

test("Pi RPC steers the running turn and does not start another process", async () => {
  const seen = { commands: [] };
  const { end, events, bound } = await adapterTurn(pi, {}, piRpcChild(seen, { hang: true }));
  const control = await bound;
  assert.equal(control.steer, STEER_NATIVE);
  await until(() => seen.commands.some((command) => command.type === "prompt"), "Pi prompt");
  const steered = await control.sendSteer("do this instead");
  assert.equal(steered.ok, true);
  assert.deepEqual(await end, { ok: true });
  assert.equal(seen.commands.filter((command) => command.type === "prompt").length, 1);
  assert.equal(seen.commands.filter((command) => command.type === "steer").length, 1);
  assert.equal(
    seen.commands.find((command) => command.type === "steer").message,
    "do this instead",
  );
  assert.ok(
    events.some((event) => event.type === "text" && String(event.text).includes("do this instead")),
  );
});

test("Pi RPC abort clears the harness queue then aborts", async () => {
  const seen = { commands: [] };
  const controller = new AbortController();
  const { end, bound } = await adapterTurn(
    { ...pi, runTurn: (input, io) => runPiRpcTurn(pi, input, io) },
    {},
    piRpcChild(seen, { hang: true }),
    { signal: controller.signal },
  );
  await bound;
  await until(() => seen.commands.some((command) => command.type === "prompt"), "Pi prompt");
  controller.abort();
  const result = await end;
  assert.equal(result.ok, false);
  assert.equal(result.reason, "unfinished");
  const types = seen.commands.map((command) => command.type);
  assert.ok(types.includes("clear_queue"));
  assert.ok(types.indexOf("clear_queue") < types.indexOf("abort"));
});

test("Pi RPC stdin EPIPE during abort is not an uncaught exception", async () => {
  // Real pipe race (not child.stdin.emit("error")): flood stdin while the child
  // is killed. Small abortPi writes alone can finish before kill and leave this
  // green even without failStdin / handleStreamErrors.
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  let stopFlood = () => {};
  try {
    const child = spawnPipedModule(`
      import { createInterface } from "node:readline";
      const rl = createInterface({ input: process.stdin });
      rl.on("line", (line) => {
        if (!line.trim()) return;
        const command = JSON.parse(line);
        if (command.type === "prompt") {
          process.stdout.write(
            JSON.stringify({
              type: "response",
              id: command.id,
              command: "prompt",
              success: true,
              data: { disposition: "started" },
            }) + "\\n",
          );
          process.stdout.write(
            JSON.stringify({
              type: "message_end",
              message: { role: "assistant", content: [{ type: "text", text: "Working." }] },
            }) + "\\n",
          );
          return;
        }
        process.stdout.write(
          JSON.stringify({
            type: "response",
            id: command.id,
            command: command.type,
            success: true,
          }) + "\\n",
        );
      });
      setInterval(() => {}, 1000);
    `);
    const controller = new AbortController();
    const { end, bound } = await adapterTurn(
      { ...pi, runTurn: (input, io) => runPiRpcTurn(pi, input, io) },
      {},
      child,
      { signal: controller.signal },
    );
    await bound;
    await until(
      () => !child.killed && child.exitCode === null,
      "Pi child still running after prompt",
    );
    await wait(50);
    stopFlood = floodStdin(child.stdin);
    controller.abort();
    await killForStdinEpipe(child);
    await wait(100);
    const result = await end;
    assert.equal(result.ok, false);
    assert.equal(result.reason, "unfinished");
    assert.equal(
      uncaught.filter((error) => error?.code === "EPIPE" || /EPIPE/.test(error?.message ?? ""))
        .length,
      0,
      `stdin EPIPE must be handled like ACP createRpc; uncaught=${uncaught.map((e) => e.message).join("; ")}`,
    );
  } finally {
    stopFlood();
    process.off("uncaughtException", onUncaught);
  }
});

test("Codex app-server steer sends turn/steer with the active turn id", async () => {
  const seen = { calls: [] };
  let hanging;
  const hang = new Promise((resolve) => {
    hanging = resolve;
  });
  const child = rpcChild(async (method, params, send) => {
    seen.calls.push([method, params]);
    if (method === "thread/start")
      return {
        thread: { id: "thread-1" },
        sandbox: { type: "workspaceWrite" },
        approvalPolicy: "never",
      };
    if (method === "turn/start") {
      setImmediate(() => hanging());
      return { turn: { id: "turn-9" } };
    }
    if (method === "turn/steer") {
      send({
        method: "turn/completed",
        params: { threadId: "thread-1", turn: { id: "turn-9", status: "completed", error: null } },
      });
      return {};
    }
    return {};
  });
  const { end, bound } = await adapterTurn(adapters.codex, { version: "steer-1" }, child);
  await hang;
  const control = await bound;
  assert.equal(control.steer, STEER_NATIVE);
  const steered = await control.sendSteer("nudge");
  assert.equal(steered.ok, true);
  assert.deepEqual(await end, { ok: true });
  const steer = seen.calls.find(([method]) => method === "turn/steer");
  assert.equal(steer[1].threadId, "thread-1");
  assert.equal(steer[1].expectedTurnId, "turn-9");
  assert.equal(steer[1].input[0].text, "nudge");
});

test("Codex exec fallback binds interrupt, not a fake native steer", async () => {
  const child = rpcChild(async () => "exit");
  const exec = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    signalCode: null,
  });
  setImmediate(() => {
    exec.stdout.write(
      `${JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "From exec" } })}\n`,
    );
    closeChild(exec);
  });
  let spawned = 0;
  const events = [];
  let control;
  const end = await adapters.codex.runTurn(
    {
      projectPath: dir,
      prompt: "go",
      session: { id: "s" },
      continuing: false,
      dataDir: dir,
      attachments: [],
      computer: null,
      connectors: [],
      version: "steer-exec",
    },
    {
      signal: new AbortController().signal,
      emit: (event) => events.push(event),
      ask: async () => ({ outcome: "cancelled" }),
      spawn() {
        spawned += 1;
        return spawned === 1 ? child : exec;
      },
      bind(next) {
        control = next;
      },
    },
  );
  assert.deepEqual(end, { ok: true });
  assert.equal(control.steer, STEER_INTERRUPT);
  assert.equal(typeof control.sendSteer, "undefined");
  assert.equal(events.find((event) => event.type === "text")?.text, "From exec");
});

test("ACP _session/steering is used only when initialize advertises it", async () => {
  assert.equal(acpSteeringAdvertised({ _meta: { steering: { supported: true } } }), true);
  assert.equal(
    acpSteeringAdvertised({ agentCapabilities: { _meta: { steering: { supported: true } } } }),
    true,
  );
  assert.equal(acpSteeringAdvertised({ agentCapabilities: {} }), false);

  const seen = { methods: [] };
  let promptResolve;
  const promptHeld = new Promise((resolve) => {
    promptResolve = resolve;
  });
  const child = rpcChild(async (method, params) => {
    seen.methods.push(method);
    if (method === "initialize")
      return {
        protocolVersion: 1,
        agentCapabilities: { promptCapabilities: { image: true } },
        _meta: { steering: { supported: true } },
      };
    if (method === "session/new")
      return {
        sessionId: "s-1",
        modes: { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }] },
      };
    if (method === "session/prompt") {
      await promptHeld;
      return { stopReason: "end_turn" };
    }
    if (method === ACP_STEER_METHOD) {
      assert.equal(params.sessionId, "s-1");
      assert.equal(params._meta.steering.idleBehavior, "promptRequired");
      assert.equal(params.prompt[0].text, "change course");
      return { outcome: "injected" };
    }
    return {};
  });
  let control;
  const bound = new Promise((resolve) => {
    control = resolve;
  });
  const pending = runAcpTurn({
    child,
    name: "Fake Agent",
    cwd: dir,
    prompt: "go",
    permission: "build",
    modes: { build: ["default"] },
    on: {
      sessionId() {},
      text() {},
      log() {},
      notice() {},
      permission: async () => ({ outcome: "cancelled" }),
      control(next) {
        control(next);
      },
    },
  });
  const boundControl = await bound;
  assert.equal(boundControl.steer, STEER_NATIVE);
  const steered = await boundControl.sendSteer("change course");
  assert.equal(steered.ok, true);
  promptResolve();
  await pending;
  assert.ok(seen.methods.includes(ACP_STEER_METHOD));
});

test("ACP without steering advertises interrupt-and-resend", async () => {
  const child = rpcChild(async (method) => {
    if (method === "initialize")
      return { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } } };
    if (method === "session/new")
      return {
        sessionId: "s-2",
        modes: { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }] },
      };
    if (method === "session/prompt") return { stopReason: "end_turn" };
    return {};
  });
  let control;
  await runAcpTurn({
    child,
    name: "Fake Agent",
    cwd: dir,
    prompt: "go",
    permission: "build",
    modes: { build: ["default"] },
    on: {
      sessionId() {},
      text() {},
      log() {},
      notice() {},
      permission: async () => ({ outcome: "cancelled" }),
      control(next) {
        control = next;
      },
    },
  });
  assert.equal(control.steer, STEER_INTERRUPT);
  assert.equal(typeof control.sendSteer, "undefined");
});

test("OpenCode JSON run fallback cannot natively steer", async () => {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    signalCode: null,
  });
  setImmediate(() => {
    child.stdout.write(
      `${JSON.stringify({ type: "text", sessionID: "oc-1", part: { text: "From run" } })}\n`,
    );
    closeChild(child);
  });
  const { end, bound } = await adapterTurn(adapters.opencode, { version: "1.14.2" }, child);
  const control = await bound;
  assert.deepEqual(await end, { ok: true });
  assert.equal(control.steer, STEER_INTERRUPT);
  assert.equal(typeof control.sendSteer, "undefined");
});
