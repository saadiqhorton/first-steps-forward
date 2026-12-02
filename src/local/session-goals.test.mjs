import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseGoalCommand } from "../shared/goal-command.mjs";
import { createSessionTurns } from "./session-turns.mjs";
import { GOAL_TURN_LIMIT, settleGoal, startGoal } from "./session-goals.mjs";

const ready = { ok: true };

function result(input, io, status, evidence) {
  const marker = /ADE_GOAL_RESULT_[\da-f-]+/.exec(input.prompt)?.[0];
  assert.ok(marker, "goal instruction has a result marker");
  io.emit({ type: "text", text: `Observation follows.\n${marker} ` });
  io.emit({ type: "text", continues: true, text: JSON.stringify({ status, evidence }) });
}

async function fixture(t, runTurn, overrides = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "ade-session-goal-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const session = {
    id: "session",
    projectId: "project",
    agentId: "codex",
    status: "ready",
    request: "Original request",
    criteria: "Original criteria",
    messages: [],
    logs: [],
    permission: "plan",
    ...overrides,
  };
  let ended;
  let count = 0;
  const finished = new Promise((resolve) => {
    ended = resolve;
  });
  const project = { id: "project", name: "Project", path: dataDir, uncommittedFiles: [] };
  const turns = createSessionTurns({
    state: {
      sessions: [session],
      projects: [project],
      agents: [{ id: "codex", name: "Codex", installed: true, signedIn: true }],
    },
    save: async () => {},
    adapters: {
      codex: { runTurn: (input, io) => runTurn(input, io, ++count) },
    },
    dataDir,
    turnContext: () => ({ computer: null, devServer: "", agentBrowser: {} }),
    turnEnded: ended,
  });
  const command = (text) => turns.goalCommand(session, parseGoalCommand(text));
  return { session, turns, command, finished, project, count: () => count };
}

test("goal commands are recognized only as standalone commands", () => {
  assert.deepEqual(parseGoalCommand(" /goal "), { action: "inspect" });
  assert.deepEqual(parseGoalCommand("/goal pause"), { action: "pause" });
  assert.deepEqual(parseGoalCommand("/goal resume"), { action: "resume" });
  assert.deepEqual(parseGoalCommand("/goal clear"), { action: "clear" });
  assert.deepEqual(parseGoalCommand("/goal tests pass\nwith fixture data"), {
    action: "set",
    condition: "tests pass\nwith fixture data",
  });
  assert.equal(parseGoalCommand("Try /goal now"), null);
  assert.equal(parseGoalCommand("/goalposts"), null);
});

test("a goal can be the first input when creating a session", { timeout: 5000 }, async (t) => {
  const f = await fixture(t, async (input, io) => {
    assert.match(input.prompt, /Session goal condition: "The three checks pass"/);
    assert.match(input.prompt, /Acceptance criteria: all checks are required/);
    assert.match(input.prompt, /Initial task context: Use the selected check workflow/);
    result(input, io, "met", "All three checks passed");
    return ready;
  });
  const session = await f.turns.start({
    project: f.project,
    agentId: "codex",
    request: "The three checks pass",
    criteria: "all checks are required",
    text: "/goal The three checks pass",
    files: [],
    options: { permission: "plan" },
    baseline: null,
    goal: "The three checks pass",
    goalContext: "Use the selected check workflow",
  });
  await f.finished;
  assert.equal(session.goal.status, "reported-met");
  assert.equal(session.goal.turns, 1);
  assert.equal(session.request, "The three checks pass");
  assert.match(session.messages[0].text, /\/goal The three checks pass/);
});

test(
  "a settled continuation reports the agent's evidence and preserves original task and options",
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t, async (input, io, count) => {
      assert.equal(input.permission, "plan");
      result(
        input,
        io,
        count === 1 ? "progress" : "met",
        count === 1 ? "2/3 passed" : "3/3 passed",
      );
      return ready;
    });
    await f.command("/goal The three checks pass");
    await f.finished;
    assert.equal(f.count(), 2);
    assert.equal(f.session.goal.status, "reported-met");
    assert.equal(f.session.goal.evidence, "3/3 passed");
    assert.equal(f.session.status, "ready");
    assert.equal(f.session.request, "Original request");
    assert.equal(f.session.criteria, "Original criteria");
    await f.command("/goal");
    assert.match(f.session.messages.at(-1).text, /The three checks pass/);
    await f.command("/goal clear");
    assert.equal(f.session.goal, undefined);
  },
);

for (const [name, makeEvidence, reason, expectedTurns] of [
  ["repeated evidence", () => "2/3 passed", /repeated previous evidence/, 2],
  ["turn cap", (count) => `Checked artifact ${count}`, /turn limit/, GOAL_TURN_LIMIT],
]) {
  test(`goal pauses on ${name}`, { timeout: 5000 }, async (t) => {
    const f = await fixture(t, async (input, io, count) => {
      result(input, io, "progress", makeEvidence(count));
      return ready;
    });
    await f.command("/goal Complete the checks");
    await f.finished;
    assert.equal(f.count(), expectedTurns);
    assert.equal(f.session.goal.status, "paused");
    assert.match(f.session.goal.reason, reason);
  });
}

test("unverified, stale, and expired outcomes cannot schedule continuation", () => {
  const goal = { ...startGoal("Checks pass"), deadline: Date.now() - 1 };
  assert.match(
    settleGoal(goal, "fresh", 'old {"status":"met","evidence":"3/3 passed"}').reason,
    /did not provide/,
  );
  assert.match(
    settleGoal(goal, "fresh", 'fresh {"status":"met","evidence":""}').reason,
    /usable goal evidence/,
  );
  assert.match(
    settleGoal(goal, "fresh", 'fresh {"status":"progress","evidence":"2/3 passed"}').reason,
    /time limit/,
  );
});

for (const action of ["pause", "clear", "manual", "permission", "failed"]) {
  test(`goal does not auto-continue after ${action}`, { timeout: 5000 }, async (t) => {
    let tellStarted;
    let release;
    const started = new Promise((resolve) => {
      tellStarted = resolve;
    });
    const wait = new Promise((resolve) => {
      release = resolve;
    });
    const f = await fixture(t, async (input, io, count) => {
      if (count > 1) {
        assert.match(input.prompt, /My follow-up/);
        io.emit({ type: "text", text: "Follow-up response." });
        return ready;
      }
      let permission;
      if (action === "permission")
        permission = io.ask({
          title: "Allow a command?",
          options: [{ optionId: "yes", kind: "allow_once", name: "Allow" }],
        });
      tellStarted();
      await wait;
      if (permission) await permission;
      result(input, io, "progress", "2/3 passed");
      if (action === "failed") return { ok: false, reason: "reported" };
      return ready;
    });
    await f.command("/goal Complete the checks");
    await started;
    if (action === "clear" || action === "pause") await f.command(`/goal ${action}`);
    if (action === "manual") await f.turns.send(f.session, { text: "My follow-up" });
    if (action === "permission") {
      assert.equal(f.session.goal.status, "paused");
      await f.turns.answer(f.session, f.session.pendingPermissions[0].id, "yes");
    }
    release();
    await f.finished;
    assert.equal(f.count(), action === "manual" ? 2 : 1);
    assert.equal(f.session.goal?.status, action === "clear" ? undefined : "paused");
    if (action === "failed") assert.equal(f.session.status, "blocked");
  });
}

test("ADE restart pauses an active goal without launching an agent", async (t) => {
  const f = await fixture(t, () => assert.fail("recovery started a goal turn"), {
    goal: startGoal("Check result"),
  });
  assert.equal(await f.turns.recover(), true);
  assert.equal(f.session.goal.status, "paused");
  assert.match(f.session.goal.reason, /restarted/);
});
