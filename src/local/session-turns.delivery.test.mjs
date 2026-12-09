import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSessionTurns } from "./session-turns.mjs";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dir = mkdtempSync(path.join(os.tmpdir(), "ade-delivery-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

async function until(check, label = "condition") {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await wait(10);
  }
  assert.fail(`timed out waiting for ${label}`);
}

function hangingTurn() {
  /** @type {((value?: unknown) => void) | null} */
  let release = null;
  /** @type {(value?: unknown) => void} */
  let resolveStarted = () => {};
  const started = new Promise((resolve) => {
    resolveStarted = resolve;
  });
  const state = {
    steers: /** @type {string[]} */ ([]),
    steerMode: "native",
    steerFails: false,
    delaySteer: false,
    hold: true,
    started,
    /** @type {((value?: unknown) => void) | null} */
    resolveSteer: null,
    release() {
      state.hold = false;
      release?.();
    },
    releaseSteer() {
      state.resolveSteer?.();
    },
    /** @type {(input: unknown, io: import("./adapters/kit.mjs").TurnIO) => Promise<{ ok: boolean }>} */
    runTurn: async (_input, turnIo) => {
      turnIo.bind?.({
        steer: state.steerMode,
        sendSteer: async (prompt) => {
          state.steers.push(prompt);
          if (state.delaySteer) {
            await new Promise((resolve) => {
              state.resolveSteer = resolve;
            });
          }
          if (state.steerFails) return { ok: false, reason: "rejected" };
          return { ok: true };
        },
      });
      resolveStarted();
      if (state.hold) {
        await new Promise((resolve) => {
          release = resolve;
          turnIo.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }
      return { ok: !turnIo.signal.aborted };
    },
  };
  return state;
}

function fixture(runTurn) {
  const state = {
    sessions: [],
    projects: [{ id: "p", name: "P", path: dir }],
    agents: [{ id: "fake", name: "Fake", installed: true, signedIn: true }],
  };
  const turns = createSessionTurns({
    state,
    save: async () => {},
    saveSoon: () => {},
    adapters: { fake: { id: "fake", runTurn } },
    dataDir: dir,
    turnContext: () => ({
      computer: null,
      devServer: "",
      agentBrowser: { available: false, note: "" },
    }),
    logs: { append: async () => {}, flush: async () => {} },
    emit: () => {},
  });
  const start = () =>
    turns.start({
      project: state.projects[0],
      agentId: "fake",
      request: "do it",
      criteria: "",
      text: "do it",
      files: [],
      options: {},
    });
  return { state, turns, start };
}

test("native steer injects into the running turn and does not start another", async () => {
  const hanging = hangingTurn();
  hanging.steerMode = "native";
  const { state, turns, start } = fixture(hanging.runTurn);
  const session = await start();
  await hanging.started;
  await turns.send(session, { text: "change course" }, "now");
  assert.deepEqual(hanging.steers, ["change course"]);
  assert.equal(session.steerNow, undefined);
  assert.equal(session.steerMode, "native");
  hanging.release();
  await until(() => session.status === "ready", "native steer turn to settle");
  assert.equal(state.sessions[0].status, "ready");
});

test("a second interrupt Send now queues instead of overwriting the first", async () => {
  let calls = 0;
  const prompts = [];
  const runTurn = async (input, io) => {
    calls += 1;
    prompts.push(input.prompt);
    if (calls === 1) {
      io.bind?.({ steer: "interrupt" });
      await new Promise((resolve) =>
        io.signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      // Stay in the slot long enough for a second Send now to see steerNow.
      await wait(40);
      return { ok: false, reason: "unfinished" };
    }
    return { ok: true };
  };
  const { turns, start } = fixture(runTurn);
  const session = await start();
  await until(() => session.steerMode === "interrupt", "interrupt bind");
  const first = turns.send(session, { text: "first-now" }, "now");
  const second = turns.send(session, { text: "second-now" }, "now");
  await first;
  await second;
  assert.match(session.steerNow ?? "", /first-now/);
  assert.equal(
    session.queuedMessages?.some((item) => item.text === "second-now"),
    true,
  );
  await until(() => calls >= 2 && session.status === "ready", "both messages send");
  assert.ok(
    prompts.some((prompt) => /first-now/.test(prompt)),
    `first-now still sent: ${JSON.stringify(prompts)}`,
  );
});

test("interrupt steer stops the run so the message is the next turn", async () => {
  let calls = 0;
  const prompts = [];
  const runTurn = async (input, io) => {
    calls += 1;
    prompts.push(input.prompt);
    if (calls === 1) {
      io.bind?.({ steer: "interrupt" });
      await new Promise((resolve) =>
        io.signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      return { ok: false, reason: "unfinished" };
    }
    return { ok: true };
  };
  const { state, turns, start } = fixture(runTurn);
  const session = await start();
  await until(() => session.steerMode === "interrupt", "interrupt bind");
  await turns.send(session, { text: "do this instead" }, "now");
  await until(() => calls === 2 && session.status === "ready", "replacement turn");
  assert.match(prompts[1], /do this instead/);
  assert.equal(state.sessions[0].steerNow, undefined);
});

test("queue-only steer keeps send-now waiting instead of injecting or interrupting", async () => {
  const hanging = hangingTurn();
  hanging.steerMode = "none";
  const { turns, start } = fixture(hanging.runTurn);
  const session = await start();
  await hanging.started;
  await turns.send(session, { text: "later please" }, "now");
  assert.equal(hanging.steers.length, 0);
  assert.equal(session.steerNow, undefined);
  assert.equal(session.queuedMessages.length, 1);
  assert.equal(session.queuedMessages[0].text, "later please");
  hanging.release();
  await until(() => session.status === "working" || session.status === "ready", "queued follow-up");
});

test("queued messages are editable and removable before they go out", async () => {
  const hanging = hangingTurn();
  hanging.steerMode = "interrupt";
  const { turns, start } = fixture(hanging.runTurn);
  const session = await start();
  await hanging.started;
  await turns.send(session, { text: "first waiting" }, "later");
  await turns.send(session, { text: "second waiting" }, "later");
  assert.equal(session.queuedMessages.length, 2);
  const [first, second] = session.queuedMessages;
  await turns.editQueued(session, first.id, "first edited");
  assert.equal(session.queuedMessages[0].text, "first edited");
  assert.equal(session.queuedMessages[0].prompt, "first edited");
  await turns.removeQueued(session, second.id);
  assert.equal(session.queuedMessages.length, 1);
  assert.equal(session.queuedMessages[0].text, "first edited");
  await turns.drop(session);
  hanging.release();
  await until(() => session.status === "ready", "turn settles with empty queue");
});

test("native steer refused while the turn is live interrupts and resends", async () => {
  const hanging = hangingTurn();
  hanging.steerMode = "native";
  hanging.steerFails = true;
  const { turns, start } = fixture(hanging.runTurn);
  const session = await start();
  await hanging.started;
  await turns.send(session, { text: "change course" }, "now");
  hanging.release();
  await until(
    () => session.status === "ready" && !turns.isBusy(session) && session.steerNow === undefined,
    "interrupted follow-up to settle",
  );
  assert.equal(session.status, "ready");
  assert.equal(session.steerNow, undefined);
});

test("failed native steer after the turn ends starts an idle follow-up", async () => {
  const hanging = hangingTurn();
  hanging.steerMode = "native";
  hanging.steerFails = true;
  hanging.delaySteer = true;
  const { turns, start } = fixture(hanging.runTurn);
  const session = await start();
  await hanging.started;
  const sending = turns.send(session, { text: "change course" }, "now");
  await until(() => hanging.steers.length === 1, "steer in flight");
  hanging.release();
  await until(() => session.status === "ready" && !turns.isBusy(session), "turn ended");
  hanging.releaseSteer();
  await sending;
  await until(
    () => session.steerNow === undefined && session.status === "ready" && !turns.isBusy(session),
    "idle follow-up to settle",
  );
  assert.equal(session.status, "ready");
  assert.equal(session.steerNow, undefined);
  assert.equal(turns.isBusy(session), false);
});

test("stop while messages are queued does not send them", async () => {
  const prompts = [];
  const hanging = hangingTurn();
  hanging.steerMode = "native";
  const wrapped = async (input, io) => {
    prompts.push(input.prompt);
    return hanging.runTurn(input, io);
  };
  const { turns, start } = fixture(wrapped);
  const session = await start();
  await hanging.started;
  await turns.send(session, { text: "waiting in line" }, "later");
  assert.equal(session.queuedMessages.length, 1);
  await turns.stop(session);
  await until(() => session.status === "stopped", "stop");
  assert.equal(session.status, "stopped");
  assert.equal(prompts.length, 1);
  assert.equal(session.queuedMessages.length, 1);
  assert.equal(session.queuedMessages[0].text, "waiting in line");
});
