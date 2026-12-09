// Session turns end to end through ADE's API, with scripted stand-ins for the
// JSON-lines agent CLIs (codex, opencode, pi) on PATH: real spawn, real
// output parsing, real turn lifecycle.
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const skip = process.platform === "win32" ? "the fake CLIs are POSIX shell shims" : false;
const FAKE = fileURLToPath(new URL("./cli-fake-agent.test-helper.mjs", import.meta.url));
const home = mkdtempSync(path.join(os.tmpdir(), "ade-turns-"));
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
mkdirSync(path.join(home, ".ade"), { mode: 0o700 });
const binDir = path.join(home, "bin");
mkdirSync(binDir);
for (const name of ["codex", "opencode", "pi"]) {
  writeFileSync(
    path.join(binDir, name),
    `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" ${name} "$@"\n`,
  );
  chmodSync(path.join(binDir, name), 0o755);
}
const invocations = path.join(home, "invocations.ndjson");
writeFileSync(invocations, "");

// One project per test, so a running turn in one never makes another wait.
const projectIds = [];
const project = (name, packageJson = { name }) => {
  const dir = path.join(home, name);
  mkdirSync(dir);
  writeFileSync(path.join(dir, "package.json"), JSON.stringify(packageJson));
  projectIds.push(name);
  return {
    id: name,
    name,
    path: dir,
    branch: "not a git repository",
    ahead: 0,
    uncommittedFiles: [],
    defaultAgent: "codex",
    addedAt: 1,
  };
};
const projects = [
  project("p-turn"),
  project("p-goal"),
  project("p-context"),
  project("p-queue"),
  project("p-queue-image"),
  project("p-recording-feedback"),
  project("p-now"),
  project("p-drop"),
  project("p-stop"),
  project("p-quota"),
  project("p-pi"),
  project("p-pi-steer"),
  project("p-pi-queue"),
  project("p-huge"),
  project("p-huge-error"),
  project("p-oc"),
  project("p-silent"),
  project("p-switch"),
  project("p-switch-race"),
  project("p-checks", {
    name: "checks",
    scripts: { test: `"${process.execPath}" -e "setTimeout(() => {}, 1200)"` },
  }),
  project("p-complete"),
  project("p-boot"),
  project("p-kind"),
  project("p-checks-stop", {
    name: "checks-stop",
    scripts: {
      typecheck: `"${process.execPath}" -e "setTimeout(() => {}, 800)"`,
      test: `"${process.execPath}" -e ""`,
    },
  }),
  project("p-manifest", {
    name: "manifest",
    scripts: { dev: "vite", "dev:backend": "node server.js" },
  }),
  project("p-handoff"),
];
const agentRow = (id, name, extra = {}) => ({
  id,
  name,
  short: name,
  tools: `${name} tools`,
  authMethod: "x",
  authNote: "x",
  installHint: "x",
  installed: true,
  version: "1.0.0",
  signedIn: true,
  carriesConversation: true,
  installMethod: "npm",
  harness: { install: "x", update: "x" },
  ...extra,
});
const agents = [
  agentRow("codex", "OpenAI Codex"),
  // OpenCode can expose free models without provider login. Its CLI, not ADE's
  // cached authentication probe, decides whether a particular model can run.
  agentRow("opencode", "OpenCode", { signedIn: false }),
  agentRow("pi", "Pi Agent", { providers: ["anthropic"] }),
];
writeFileSync(
  path.join(home, ".ade", "agents-status.json"),
  JSON.stringify({ fetchedAt: Date.now(), agents }),
);
writeFileSync(
  path.join(home, ".ade", "workspace.json"),
  JSON.stringify({
    projects,
    sessions: [
      {
        id: "s-biglog",
        projectId: "p-boot",
        agentId: "codex",
        createdBy: "codex",
        request: "task",
        criteria: "",
        status: "complete",
        messages: [],
        changes: [],
        checks: [],
        logs: [
          "$ codex exec",
          JSON.stringify({
            type: "agent_end",
            willRetry: false,
            messages: ["m".repeat(1_700_000)],
          }),
        ],
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "s-interrupted",
        projectId: "p-boot",
        agentId: "codex",
        createdBy: "codex",
        request: "task",
        criteria: "",
        status: "working",
        steerNow: "go now",
        pendingPermissions: [{ id: "q1", title: "Run", options: [] }],
        messages: [],
        changes: [],
        checks: [],
        logs: [],
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    processes: [],
  }),
);
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.PATH = `${binDir}${path.delimiter}${process.env.PATH}`;
process.env.FAKE_CLI_LOG = invocations;

const {
  handle,
  start: startAde,
  setListenAddress,
  _setAgentsForTest,
  _getSessionForTest,
} = await import("./ade-local.mjs");
const { callApi } = await import("./api-request.test-helper.mjs");
_setAgentsForTest(agents);
await startAde();
// What the serving HTTP server records once it listens; agents get this base URL.
setListenAddress({ address: "127.0.0.1", family: "IPv4", port: 3000 });

const call = async (urlPath, body) => {
  const res = await callApi(handle, {
    url: `http://127.0.0.1:3000${urlPath}`,
    body,
    remoteAddress: "::ffff:127.0.0.1",
  });
  return { status: res.status, json: await res.json() };
};
async function waitFor(check, what, ms = 15000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const session = (id) => _getSessionForTest(id);
const settled = (id) => {
  const s = session(id);
  return s && !s.pid && ["ready", "blocked", "stopped"].includes(s.status) ? s : null;
};
/** Agent turns (not version, auth or model probes) started in a project. */
const turns = (projectId) =>
  readFileSync(invocations, "utf8")
    .split("\n")
    // A CLI may be mid-append: only newline-terminated lines are complete.
    .slice(0, -1)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter(
      (inv) =>
        inv.cwd === path.join(home, projectId) &&
        (inv.args[0] === "exec" ||
          inv.args[0] === "run" ||
          inv.args.includes("-p") ||
          (inv.args.includes("--mode") && inv.args[inv.args.indexOf("--mode") + 1] === "rpc")),
    );
const promptOf = (inv) => inv.args.at(-1);
const systemTexts = (s) => s.messages.filter((m) => m.role === "system").map((m) => m.text);
const gates = [];
/** A gate file: turns in the "gate" scenario wait until it is opened. */
const gate = () => {
  const file = path.join(home, `gate-${gates.length + 1}`);
  gates.push(file);
  process.env.FAKE_CLI_GATE = file;
  return { open: () => writeFileSync(file, "") };
};
// A failed test must not leave a gated fake agent holding the test process open.
test.after(() => {
  for (const file of gates) writeFileSync(file, "");
});
const start = async (projectId, scenario = "text", extra = {}) => {
  process.env.FAKE_CLI_SCENARIO = scenario;
  const created = await call("/api/sessions", {
    projectId,
    agentId: "codex",
    request: "tidy the readme wording",
    ...extra,
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  return created.json.id;
};

test("boot recovery stops an interrupted turn and forgets what died with it", { skip }, () => {
  const s = session("s-interrupted");
  assert.equal(s.status, "stopped");
  assert.equal(s.steerNow, undefined);
  assert.equal(s.pendingPermissions, undefined);
  assert.ok(systemTexts(s).some((t) => t.startsWith("ADE restarted and stopped")));
});

test("boot shrinks stored logs and the next save drops the old megabytes", { skip }, async () => {
  const stored = session("s-biglog").logs;
  assert.equal(stored, undefined);
  const onDisk = () => readFileSync(path.join(home, ".ade", "workspace.json"), "utf8");
  await waitFor(() => !onDisk().includes("mmmmmmmmmm"), "the shrunk workspace to be saved");
  const logFile = path.join(home, ".ade", "session-logs", "s-biglog.jsonl");
  const lines = readFileSync(logFile, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(lines[0].text, "$ codex exec");
  assert.deepEqual(JSON.parse(lines[1].text), { type: "agent_end", willRetry: false });
});

test("a Codex turn runs to ready with the agent's reply", { skip }, async () => {
  const id = await start("p-turn");
  const done = await waitFor(() => settled(id), "the turn");
  assert.equal(done.status, "ready");
  assert.equal(done.agentSessionId, "thread-1");
  assert.equal(done.messages.at(-1).text, "Done.");
  assert.equal(done.summary, "Done.");
  const [first] = turns("p-turn");
  assert.deepEqual(first.args.slice(0, 2), ["exec", "--json"]);
  assert.ok(first.args.includes("workspace-write"));
  assert.match(promptOf(first), /^Safety instructions:/);
  assert.match(promptOf(first), /Task: tidy the readme wording$/);
  // The agent browser tools reach ADE's real URL through Codex's MCP config, and tell ADE
  // which session asks.
  assert.ok(
    first.args.includes(
      `mcp_servers.ade_computer.env={ADE_API="http://127.0.0.1:3000",ADE_PROJECT_ID="p-turn",ADE_SESSION_ID="${id}"}`,
    ),
  );
});

test("POST /api/sessions starts a goal on the first turn", { skip }, async () => {
  process.env.FAKE_CLI_SCENARIO = "text";
  const condition = "The three checkout regression checks pass";
  const created = await call("/api/sessions", {
    projectId: "p-goal",
    agentId: "codex",
    request: condition,
    criteria: "All three checks pass",
    goal: condition,
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal(created.json.goal.status, "active");
  assert.equal(created.json.goal.turns, 1);

  const settledGoalSession = await waitFor(() => settled(created.json.id), "the first goal turn");
  assert.equal(settledGoalSession.goal.status, "paused");
  const [first] = turns("p-goal");
  assert.match(
    promptOf(first),
    /Session goal condition: "The three checkout regression checks pass"/,
  );
  assert.match(promptOf(first), /Acceptance criteria: All three checks pass/);
});

test(
  "selected context stays visible as pills while full prompts reach the agent",
  { skip },
  async () => {
    const initial = {
      text: "Review this",
      references: [{ kind: "folder", label: "my folder", detail: "src/my folder" }],
    };
    const prompt = 'Review this\n\nSelected context:\n- Project folder: "src/my folder"';
    const id = await start("p-context", "text", { request: prompt, presentation: initial });
    await waitFor(() => settled(id), "the initial turn");
    assert.deepEqual(session(id).messages[0].presentation, initial);
    assert.ok(promptOf(turns("p-context")[0]).includes(prompt));
    const followup = {
      text: "Check again",
      references: [{ kind: "skill", label: "test-skill", detail: "/skills/test/SKILL.md" }],
    };
    const nextPrompt =
      'Check again\n\nSelected context:\n- Use the "test-skill" skill: read and follow "/skills/test/SKILL.md".';
    const response = await call(`/api/sessions/${id}/messages`, {
      text: nextPrompt,
      presentation: followup,
    });
    assert.equal(response.status, 200);
    await waitFor(() => turns("p-context").length === 2 && settled(id), "the follow-up");
    assert.deepEqual(
      session(id)
        .messages.filter((m) => m.role === "user")
        .at(-1).presentation,
      followup,
    );
    assert.ok(promptOf(turns("p-context")[1]).includes(nextPrompt));
    const rejected = await call(`/api/sessions/${id}/messages`, {
      text: "hello",
      presentation: { text: "hi", references: [{ kind: "unknown" }] },
    });
    assert.equal(rejected.status, 400);
  },
);

test("a follow-up during a turn waits, then runs as the next turn", { skip }, async () => {
  const { open } = gate();
  const id = await start("p-queue", "gate");
  await waitFor(() => session(id).messages.some((m) => m.text === "Working."), "the first reply");
  const queued = await call(`/api/sessions/${id}/messages`, { text: "also fix the title" });
  assert.equal(queued.status, 200);
  assert.equal(session(id).queuedMessages.length, 1);
  assert.equal(session(id).queuedMessages[0].text, "also fix the title");
  assert.equal(turns("p-queue").length, 1);
  open();
  await waitFor(() => turns("p-queue").length === 2 && settled(id), "the queued turn");
  const second = turns("p-queue")[1];
  assert.deepEqual(second.args.slice(0, 3), ["exec", "resume", "--json"]);
  assert.ok(second.args.includes("thread-1"));
  assert.match(promptOf(second), /Task: also fix the title$/);
  assert.equal(session(id).status, "ready");
  assert.deepEqual(session(id).queuedMessages, []);
});

test(
  "queued browser feedback keeps image attachments as native agent input",
  { skip },
  async () => {
    const { open } = gate();
    const id = await start("p-queue-image", "gate");
    await waitFor(() => session(id).messages.some((m) => m.text === "Working."), "the first reply");
    const image = await call("/api/attachments", {
      name: "frames.png",
      mime: "image/png",
      contentBase64: Buffer.from("image bytes").toString("base64"),
    });
    assert.equal(image.status, 201);
    const queued = await call(`/api/sessions/${id}/messages`, {
      text: "Review these frames",
      attachmentIds: [image.json.id],
    });
    assert.equal(queued.status, 200);
    open();
    await waitFor(
      () => turns("p-queue-image").length === 2 && settled(id),
      "the queued image turn",
    );
    const second = turns("p-queue-image")[1];
    const flag = second.args.indexOf("--image");
    assert.ok(flag >= 0);
    assert.equal(
      second.args[flag + 1],
      path.join(home, ".ade", "attachments", image.json.id, "file"),
    );
    assert.match(promptOf(second), /Review these frames/);
  },
);

test(
  "recording feedback gives the agent its video path and native timeline image",
  { skip },
  async () => {
    const id = await start("p-recording-feedback", "initial task");
    await waitFor(() => settled(id), "initial turn to finish");
    const upload = await call("/api/attachments/recording/start", {});
    assert.equal(upload.status, 201);
    const videoBytes = Buffer.from("recorded-webm-bytes");
    const chunks = async function* () {
      yield videoBytes;
    };
    const chunk = await callApi(handle, {
      url: `http://127.0.0.1:3000/api/attachments/recording/${upload.json.id}/chunk?sequence=0`,
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: chunks(),
    });
    assert.equal(chunk.status, 200);
    const video = await call(`/api/attachments/recording/${upload.json.id}/finish`, {});
    assert.equal(video.status, 201);
    const image = await call("/api/attachments", {
      name: "timeline.png",
      mime: "image/png",
      contentBase64: Buffer.from("image bytes").toString("base64"),
    });
    assert.equal(image.status, 201);
    const sent = await call(`/api/sessions/${id}/messages`, {
      text: "Review the recording and timeline",
      attachmentIds: [video.json.id, image.json.id],
    });
    assert.equal(sent.status, 200);
    await waitFor(
      () => turns("p-recording-feedback").length === 2 && settled(id),
      "recording feedback turn",
    );
    const second = turns("p-recording-feedback")[1];
    const videoPath = path.join(home, ".ade", "attachments", video.json.id, "file");
    const imagePath = path.join(home, ".ade", "attachments", image.json.id, "file");
    assert.deepEqual(readFileSync(videoPath), videoBytes);
    assert.match(promptOf(second), /Review the recording and timeline/);
    assert.ok(promptOf(second).includes(videoPath));
    assert.ok(promptOf(second).includes(imagePath));
    assert.equal(second.args[second.args.indexOf("--image") + 1], imagePath);
    assert.ok(!second.args.includes(videoPath));
    const message = session(id).messages.find(
      (entry) => entry.text === "Review the recording and timeline",
    );
    assert.deepEqual(
      message.attachments.map((entry) => entry.id),
      [video.json.id, image.json.id],
    );
  },
);

test("send now stops the running turn and runs the message next", { skip }, async () => {
  const { open } = gate();
  const id = await start("p-now", "gate");
  await waitFor(() => session(id).messages.some((m) => m.text === "Working."), "the first reply");
  process.env.FAKE_CLI_SCENARIO = "text";
  const now = await call(`/api/sessions/${id}/messages`, { text: "stop, do this", when: "now" });
  assert.equal(now.status, 200);
  const done = await waitFor(
    () => turns("p-now").length === 2 && settled(id),
    "the replacement turn",
  );
  open();
  assert.equal(done.status, "ready");
  assert.match(promptOf(turns("p-now")[1]), /Task: stop, do this$/);
  assert.equal(done.steerNow, undefined);
  // The interrupted turn is not reported as a failure.
  assert.ok(!systemTexts(done).some((t) => t.startsWith("Agent process exited")));
});

test("a waiting message can be dropped, or released to run now", { skip }, async () => {
  const { open } = gate();
  const id = await start("p-drop", "gate");
  await waitFor(() => session(id).messages.some((m) => m.text === "Working."), "the first reply");
  await call(`/api/sessions/${id}/messages`, { text: "never mind this" });
  const dropped = await call(`/api/sessions/${id}/messages`, { when: "drop" });
  assert.equal(dropped.status, 200);
  assert.deepEqual(session(id).queuedMessages, []);
  assert.ok(systemTexts(session(id)).includes("The waiting message will not be sent."));
  const nothing = await call(`/api/sessions/${id}/messages`, { when: "release" });
  assert.equal(nothing.status, 400);

  await call(`/api/sessions/${id}/messages`, { text: "release me" });
  process.env.FAKE_CLI_SCENARIO = "text";
  const released = await call(`/api/sessions/${id}/messages`, { when: "release" });
  assert.equal(released.status, 200);
  const done = await waitFor(
    () => turns("p-drop").length === 2 && settled(id),
    "the released turn",
  );
  open();
  assert.equal(done.status, "ready");
  assert.match(promptOf(turns("p-drop")[1]), /Task: release me$/);
});

test("stop ends the running turn and keeps the session stopped", { skip }, async () => {
  gate();
  const id = await start("p-stop", "gate");
  await waitFor(() => session(id).messages.some((m) => m.text === "Working."), "the first reply");
  const stopped = await call(`/api/sessions/${id}/stop`, {});
  assert.equal(stopped.status, 200);
  const done = await waitFor(() => settled(id), "the stop");
  assert.equal(done.status, "stopped");
  assert.ok(
    systemTexts(done).includes(
      "Stopped. Files are kept. Send a message when you want it to continue.",
    ),
  );
  assert.equal(turns("p-stop").length, 1);
});

test("a rate-limited turn is blocked with the quota recovery state", { skip }, async () => {
  const id = await start("p-quota", "quota");
  const done = await waitFor(() => settled(id), "the failed turn");
  assert.equal(done.status, "blocked");
  assert.equal(done.failureKind, "provider_quota");
  assert.ok(
    systemTexts(done).some(
      (t) => t.startsWith("Provider quota or rate limit reached") && t.includes("try again in 20s"),
    ),
  );
});

test("Pi's settled error blocks a turn that exited 0", { skip }, async () => {
  const id = await start("p-pi", "settled-error", { agentId: "pi" });
  const done = await waitFor(() => settled(id), "the failed turn");
  assert.equal(done.status, "blocked");
  const texts = systemTexts(done);
  assert.ok(texts.includes("Provider overloaded"));
  assert.ok(texts.some((t) => t.startsWith("The agent reported that this turn failed")));
  const [first] = turns("p-pi");
  assert.ok(first.args.includes("--provider") && first.args.includes("anthropic"));
  assert.equal(first.args[first.args.indexOf("--mode") + 1], "rpc");
  assert.ok(!first.args.includes("-p"));
});

test("Pi RPC send-now steers the running turn instead of starting another", { skip }, async () => {
  const { open } = gate();
  const id = await start("p-pi-steer", "gate", { agentId: "pi" });
  await waitFor(() => session(id).messages.some((m) => m.text === "Working."), "the first reply");
  assert.equal(session(id).steerMode, "native");
  const now = await call(`/api/sessions/${id}/messages`, { text: "do this instead", when: "now" });
  assert.equal(now.status, 200);
  assert.equal(turns("p-pi-steer").length, 1);
  assert.equal(session(id).steerNow, undefined);
  open();
  const done = await waitFor(() => settled(id), "the steered turn");
  assert.equal(done.status, "ready");
  assert.equal(turns("p-pi-steer").length, 1);
  assert.ok(
    done.messages.some((m) => m.role === "agent" && String(m.text).includes("do this instead")),
  );
});

test("Pi queued follow-ups are editable and a stop does not send them", { skip }, async () => {
  const { open } = gate();
  const id = await start("p-pi-queue", "gate", { agentId: "pi" });
  await waitFor(() => session(id).messages.some((m) => m.text === "Working."), "the first reply");
  const queued = await call(`/api/sessions/${id}/messages`, { text: "waiting in line" });
  assert.equal(queued.status, 200);
  assert.equal(session(id).queuedMessages.length, 1);
  const queueId = session(id).queuedMessages[0].id;
  const edited = await call(`/api/sessions/${id}/messages`, {
    when: "edit",
    queueId,
    text: "waiting edited",
  });
  assert.equal(edited.status, 200);
  assert.equal(session(id).queuedMessages[0].text, "waiting edited");
  const refused = await call(`/api/sessions/${id}/messages`, {
    when: "edit",
    queueId,
    text: "git push origin main",
  });
  assert.equal(refused.status, 403);
  assert.match(refused.json.error, /was not sent/);
  assert.equal(session(id).queuedMessages[0].text, "waiting edited");
  const stopped = await call(`/api/sessions/${id}/stop`, {});
  assert.equal(stopped.status, 200);
  open();
  const done = await waitFor(() => settled(id), "the stop");
  assert.equal(done.status, "stopped");
  assert.equal(turns("p-pi-queue").length, 1);
  assert.equal(session(id).queuedMessages.length, 1);
  assert.equal(session(id).queuedMessages[0].text, "waiting edited");
});

test("a megabyte Pi line is stored as small valid JSON and the reply stays", { skip }, async () => {
  const id = await start("p-huge", "huge", { agentId: "pi" });
  const done = await waitFor(() => settled(id), "the turn");
  assert.equal(done.status, "ready");
  const logResponse = await call(`/api/sessions/${id}/logs?after=0`);
  const logs = logResponse.json.lines.map((line) => line.text);
  assert.ok(logs.length > 2);
  for (const line of logs) assert.ok(line.length < 8192, `a ${line.length}-char line`);
  const events = logs.filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  const agentEnd = events.find((event) => event.type === "agent_end");
  assert.ok(agentEnd && !("messages" in agentEnd));
  const toolEnd = events.find((event) => event.type === "tool_execution_end");
  assert.match(toolEnd.result, /^A{500}…\[\+299500 chars\]$/);
  // A short line is stored exactly as the CLI wrote it.
  assert.ok(
    logs.includes(
      JSON.stringify({
        type: "message_end",
        message: { role: "assistant", content: [{ type: "text", text: "Done." }] },
      }),
    ),
  );
  assert.ok(done.messages.some((m) => m.role === "agent" && m.text === "Done."));
});

test("a failure inside a megabyte Pi line is still classified", { skip }, async () => {
  const id = await start("p-huge-error", "huge-error", { agentId: "pi" });
  const done = await waitFor(() => settled(id), "the failed turn");
  assert.equal(done.status, "blocked");
  assert.equal(done.failureKind, "provider_quota");
  assert.ok(systemTexts(done).some((t) => t.includes("try again in 20s")));
  const logResponse = await call(`/api/sessions/${id}/logs?after=0`);
  assert.ok(logResponse.json.lines.every((line) => line.text.length < 8192));
});

test("unsigned OpenCode starts and reports its model error honestly", { skip }, async () => {
  const id = await start("p-oc", "silent-error", { agentId: "opencode" });
  assert.ok(id, "session creation did not require a fabricated signed-in status");
  const done = await waitFor(() => settled(id), "the failed turn");
  assert.equal(done.status, "blocked");
  assert.equal(done.failureKind, "model_not_found");

  process.env.FAKE_CLI_SCENARIO = "permission";
  await call(`/api/sessions/${id}/messages`, { text: "try again" });
  const again = await waitFor(() => turns("p-oc").length === 2 && settled(id), "the second turn");
  assert.equal(again.status, "ready");
  assert.equal(again.failureKind, undefined);
  assert.ok(
    systemTexts(again).some((t) =>
      t.startsWith("OpenCode requested permission for bash (rm -rf build)"),
    ),
  );
  assert.ok(turns("p-oc")[1].args.includes("--session"));
});

test("other unsigned agents remain blocked before their CLI starts", { skip }, async () => {
  _setAgentsForTest(
    agents.map((agent) => (agent.id === "codex" ? { ...agent, signedIn: false } : agent)),
  );
  try {
    const refused = await call("/api/sessions", {
      projectId: "p-silent",
      agentId: "codex",
      request: "tidy the readme wording",
    });
    assert.equal(refused.status, 400);
    assert.match(refused.json.error, /authenticated/);
    assert.equal(turns("p-silent").length, 0);
  } finally {
    _setAgentsForTest(agents);
  }
});

test("a turn that exits 0 with no reply says so and stays ready", { skip }, async () => {
  const id = await start("p-silent", "silent");
  const done = await waitFor(() => settled(id), "the turn");
  assert.equal(done.status, "ready");
  assert.ok(systemTexts(done).some((t) => t.startsWith("The CLI exited successfully but did not")));
});

test(
  "model and provider changes do not start a CLI until the user sends a message",
  { skip },
  async () => {
    const id = await start("p-switch", "text", { model: "gpt-5.5", effort: "high" });
    await waitFor(() => settled(id), "the first turn");
    const modelChanged = await call(`/api/sessions/${id}/model`, { model: "gpt-5.6-sol" });
    assert.equal(modelChanged.status, 200);
    assert.equal(modelChanged.json.status, "ready");
    assert.equal(turns("p-switch").length, 1);

    const switched = await call(`/api/sessions/${id}/switch-agent`, {
      agentId: "opencode",
      model: "opencode-go/gpt-5.6-luna",
      permission: "build",
    });
    assert.equal(switched.status, 200);
    assert.equal(switched.json.carriesConversation, false);
    assert.equal(switched.json.status, "ready");
    assert.equal(switched.json.model, "opencode-go/gpt-5.6-luna");
    assert.equal(turns("p-switch").length, 1);
    assert.match(systemTexts(switched.json).at(-1), /No agent turn was started/);

    const message = await call(`/api/sessions/${id}/messages`, { text: "keep going" });
    assert.equal(message.status, 200);
    const done = await waitFor(
      () => turns("p-switch").length === 2 && settled(id),
      "the first OpenCode turn",
    );
    assert.equal(done.status, "ready");
    assert.equal(done.agentId, "opencode");
    assert.equal(done.model, "opencode-go/gpt-5.6-luna");
    assert.equal(done.effort, undefined);
    assert.ok(
      systemTexts(done).some((t) => t.startsWith("Switched from OpenAI Codex to OpenCode")),
    );
    const second = turns("p-switch")[1];
    assert.equal(second.agent, "opencode");
    assert.match(promptOf(second), /A different coding agent worked on this task before you/);
    assert.match(promptOf(second), /Original request: tidy the readme wording/);
    assert.match(promptOf(second), /User follow-up: keep going/);
    assert.ok(second.args.includes("opencode-go/gpt-5.6-luna"));
  },
);

test(
  "a message sent right after an agent switch starts exactly one fresh turn",
  { skip },
  async () => {
    const id = await start("p-switch-race");
    await waitFor(() => settled(id), "the first turn");
    const { open } = gate();
    process.env.FAKE_CLI_SCENARIO = "gate";
    await call(`/api/sessions/${id}/switch-agent`, { agentId: "opencode" });
    const followUp = await call(`/api/sessions/${id}/messages`, { text: "and the footer" });
    assert.equal(followUp.status, 200);
    await waitFor(() => turns("p-switch-race").length === 2, "the user-requested turn to start");
    // Give a wrongly auto-started provider turn time to show up.
    await sleep(500);
    assert.equal(turns("p-switch-race").length, 2, "only one turn runs at a time");
    process.env.FAKE_CLI_SCENARIO = "text";
    open();
    const done = await waitFor(() => settled(id), "the user-requested turn");
    assert.equal(done.status, "ready");
    assert.match(promptOf(turns("p-switch-race")[1]), /User follow-up: and the footer/);
  },
);

test(
  "checks run on a ready session; send now during checks runs the message",
  { skip },
  async () => {
    const id = await start("p-checks");
    await waitFor(() => settled(id), "the first turn");
    const ran = await call(`/api/sessions/${id}/checks`, {});
    assert.equal(ran.status, 200);
    assert.equal(ran.json.status, "ready");
    assert.equal(ran.json.checks.find((c) => c.name === "Unit tests").status, "passed");
    assert.equal(ran.json.checks.find((c) => c.name === "Lint").status, "skipped");

    const running = call(`/api/sessions/${id}/checks`, {});
    await waitFor(() => session(id).status === "verifying", "checks to start");
    const busy = await call(`/api/sessions/${id}/checks`, {});
    assert.equal(busy.status, 409);
    const now = await call(`/api/sessions/${id}/messages`, { text: "skip checks", when: "now" });
    assert.equal(now.status, 200);
    await running;
    const done = await waitFor(
      () => turns("p-checks").length === 2 && settled(id),
      "the message after checks",
    );
    assert.equal(done.status, "ready");
    assert.match(promptOf(turns("p-checks")[1]), /Task: skip checks$/);
  },
);

test("complete waits for the agent; reopen makes it ready again", { skip }, async () => {
  const { open } = gate();
  const id = await start("p-complete", "gate");
  await waitFor(() => session(id).messages.some((m) => m.text === "Working."), "the first reply");
  assert.equal((await call(`/api/sessions/${id}/complete`, {})).status, 409);
  open();
  await waitFor(() => settled(id), "the turn");
  const completed = await call(`/api/sessions/${id}/complete`, {});
  assert.equal(completed.status, 200);
  assert.equal(completed.json.status, "complete");
  assert.equal((await call(`/api/sessions/${id}/messages`, { text: "more" })).status, 409);
  const reopened = await call(`/api/sessions/${id}/reopen`, {});
  assert.equal(reopened.json.status, "ready");
});

test("failureKind always describes the latest turn", { skip }, async () => {
  const id = await start("p-kind", "quota");
  const next = async (scenario, n) => {
    process.env.FAKE_CLI_SCENARIO = scenario;
    await call(`/api/sessions/${id}/messages`, { text: `try ${n}` });
    return waitFor(() => turns("p-kind").length === n && settled(id), `turn ${n}`);
  };
  assert.equal((await waitFor(() => settled(id), "turn 1")).failureKind, "provider_quota");
  // A generic failure clears the earlier diagnosis instead of repeating it.
  const crashed = await next("crash", 2);
  assert.equal(crashed.status, "blocked");
  assert.equal(crashed.failureKind, undefined);
  assert.ok(systemTexts(crashed).some((t) => t.startsWith("Agent process exited with code 2")));
  assert.equal((await next("quota", 3)).failureKind, "provider_quota");
  const ok = await next("text", 4);
  assert.equal(ok.status, "ready");
  assert.equal(ok.failureKind, undefined);
});

test("a stop during checks is never overwritten by the checks finishing", { skip }, async () => {
  const id = await start("p-checks-stop");
  await waitFor(() => settled(id), "the first turn");
  const running = call(`/api/sessions/${id}/checks`, {});
  await waitFor(() => session(id).status === "verifying", "checks to start");
  const stopped = await call(`/api/sessions/${id}/stop`, {});
  assert.equal(stopped.json.status, "stopped");
  const ran = await running;
  assert.equal(ran.status, 200);
  assert.equal(ran.json.status, "stopped");
  // The check that was running finishes; the next one never starts.
  assert.equal(
    ran.json.checks.find((c) => c.name === "Unit tests"),
    undefined,
  );
  assert.equal(session(id).status, "stopped");
});

test(
  "the context manifest gives the agent its browser, dev server rules and services",
  { skip },
  async () => {
    const id = await start("p-manifest");
    await waitFor(() => settled(id), "the turn");
    const prompt = promptOf(turns("p-manifest")[0]);
    // The tool list comes from the tool definitions, browser_* tools included.
    assert.match(prompt, /agent browser: available \(1280x800; tools: [^)]*computer_open_url/);
    for (const tool of [
      "computer_screenshot",
      "dev_server_start",
      "browser_snapshot",
      "browser_upload",
    ])
      assert.ok(prompt.includes(tool), `the prompt lists ${tool}`);
    assert.match(
      prompt,
      /only with the dev_server_start\/dev_server_stop\/dev_server_status tools; never start a server yourself/,
    );
    // Without a dev script the agent proposes a command for the user to approve once.
    assert.match(
      prompt,
      /no package\.json dev script and no approved dev command, propose one: call dev_server_start with command .* and cwd .*ADE asks the user to approve it once/,
    );
    assert.match(
      prompt,
      /dev server at turn start: [^;]*; package\.json dev script \(npm run dev\)/,
    );
    assert.match(prompt, /verify it in your agent browser/);
    assert.match(prompt, /instead of asking the user which frontend port/);
    assert.match(
      prompt,
      /Additional package scripts: dev:backend\. ADE does not verify whether these services are running/,
    );
    const manifest = session(id).manifest;
    assert.equal(manifest.agentComputer.available, true);
    assert.equal(manifest.agentComputer.screen, "1280x800");

    // Pi gets the same browser, as a Pi extension.
    process.env.FAKE_CLI_SCENARIO = "text";
    const switched = await call(`/api/sessions/${id}/switch-agent`, { agentId: "pi" });
    assert.equal(switched.json.status, "ready");
    assert.equal(turns("p-manifest").length, 1);
    await call(`/api/sessions/${id}/messages`, { text: "continue with Pi" });
    await waitFor(() => turns("p-manifest").length === 2 && settled(id), "the Pi turn");
    const piArgs = turns("p-manifest")[1].args;
    assert.ok(
      piArgs[piArgs.indexOf("-e") + 1].endsWith(
        path.join("src", "local", "computer-pi-extension.mjs"),
      ),
    );
    assert.ok(piArgs[piArgs.indexOf("--tools") + 1].includes("computer_open_url"));
  },
);

test("removed appearance and help routes answer 404 instead of 500", { skip }, async () => {
  for (const urlPath of [
    "/api/workspace/appearance",
    "/api/workspace/help",
    "/api/appearance",
    "/api/help",
  ]) {
    const res = await call(urlPath);
    assert.equal(res.status, 404, `${urlPath} should be gone`);
    assert.match(res.json.error, /not found/i);
  }
});

test(
  "a confirmed request starts one turn in another project and brings its reply back",
  { skip },
  async () => {
    process.env.FAKE_CLI_SCENARIO = "text";
    const created = await call("/api/workspace/assistant/threads", { agentId: "codex" });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const threadId = created.json.thread.id;

    const sent = await call("/api/workspace/handoffs", {
      source: { kind: "assistant", id: threadId },
      targets: [{ projectId: "p-handoff", request: "summarize the readme" }],
      deliveryKey: "e2e-handoff",
    });
    assert.equal(sent.status, 202, JSON.stringify(sent.json));
    const handoff = sent.json.handoffs[0];
    assert.equal(handoff.status, "delivered");
    assert.ok(handoff.targetSessionId);
    assert.equal(handoff.href, `/p/p-handoff/conversations/${handoff.targetSessionId}`);

    const target = await waitFor(() => settled(handoff.targetSessionId), "the destination turn");
    assert.equal(target.status, "ready");
    const prompt = promptOf(turns("p-handoff")[0]);
    assert.match(prompt, /Task: summarize the readme$/);
    assert.equal(session(handoff.targetSessionId).createdBy, "workspace-assistant");
    assert.equal(session(handoff.targetSessionId).handoffId, handoff.id);

    // The reply is returned to the chat that asked, with a link to the turn.
    const listed = await waitFor(async () => {
      const result = await call(`/api/workspace/handoffs?sourceThreadId=${threadId}`);
      return result.json.handoffs[0]?.status === "replied" ? result.json.handoffs[0] : null;
    }, "the returned answer");
    assert.equal(listed.answer, "Done.");
    assert.equal(listed.answerMessageId, session(handoff.targetSessionId).messages.at(-1).id);

    const thread = await call(`/api/workspace/assistant/threads/${threadId}`);
    const returned = thread.json.messages.find((m) => m.handoffId === handoff.id);
    assert.ok(returned, "the assistant chat holds the returned answer");
    assert.match(returned.text, /p-handoff replied/);
    assert.match(returned.text, /Done\./);

    // A retried delivery key does not start a second turn.
    const again = await call("/api/workspace/handoffs", {
      source: { kind: "assistant", id: threadId },
      targets: [{ projectId: "p-handoff", request: "summarize the readme" }],
      deliveryKey: "e2e-handoff",
    });
    assert.equal(again.json.handoffs[0].id, handoff.id);
    assert.equal(turns("p-handoff").length, 1);
  },
);
