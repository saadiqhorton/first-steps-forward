import test from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  utimesSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const home = mkdtempSync(path.join(os.tmpdir(), "ade-enjoy-"));
mkdirSync(path.join(home, ".ade"), { mode: 0o700 });
// Scripted agent CLIs on PATH, so no test ever runs a real agent.
const FAKE = fileURLToPath(new URL("./cli-fake-agent.test-helper.mjs", import.meta.url));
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
const workspaceFile = path.join(home, ".ade", "workspace.json");
const projectDir = path.join(home, "proj");
mkdirSync(projectDir);
writeFileSync(path.join(projectDir, "package.json"), JSON.stringify({ name: "proj" }));

const seedAgents = [
  {
    id: "codex",
    name: "OpenAI Codex",
    short: "Codex",
    tools: "tools",
    authMethod: "x",
    authNote: "x",
    installHint: "x",
    installed: true,
    version: "1.0.0",
    signedIn: true,
    carriesConversation: true,
    installMethod: "other",
    installPath: "/opt/codex/bin/codex",
    harness: {
      install: "npm install -g @openai/codex",
      update: "codex update",
    },
  },
  {
    id: "opencode",
    name: "OpenCode",
    short: "OpenCode",
    tools: "tools",
    authMethod: "x",
    authNote: "x",
    installHint: "x",
    installed: false,
    signedIn: false,
    carriesConversation: true,
    installMethod: "missing",
    harness: {
      install: "npm install -g opencode-ai",
      update: "opencode upgrade --method npm",
    },
  },
  {
    id: "pi",
    name: "Pi",
    short: "Pi",
    tools: "tools",
    authMethod: "x",
    authNote: "x",
    installHint: "x",
    installed: true,
    version: "0.1.0",
    signedIn: true,
    carriesConversation: true,
    installMethod: "npm",
    installPath: "/usr/lib/node_modules/@earendil-works/pi-coding-agent/bin/pi",
    harness: {
      install: "npm install -g --ignore-scripts @earendil-works/pi-coding-agent",
      update: "pi update --self",
    },
  },
];

writeFileSync(
  path.join(home, ".ade", "agents-status.json"),
  JSON.stringify({ fetchedAt: Date.now(), agents: seedAgents }),
);
writeFileSync(
  path.join(home, ".ade", "models-cache-codex.json"),
  JSON.stringify({
    version: 3,
    fingerprint: "codex|1.0.0",
    fetchedAt: Date.now(),
    models: [
      {
        id: "gpt-5.5",
        efforts: ["low", "medium", "high"],
        defaultEffort: "medium",
        speeds: ["fast"],
      },
    ],
    source: "live",
    command: "codex debug models",
  }),
);

const seedSession = (id, status, agentId = "codex") => ({
  id,
  projectId: "p1",
  agentId,
  createdBy: agentId,
  request: "task",
  criteria: "",
  status,
  messages: [],
  changes: [],
  checks: [],
  logs: [],
  createdAt: 1,
  updatedAt: 1,
});

writeFileSync(
  workspaceFile,
  JSON.stringify({
    projects: [
      {
        id: "p1",
        name: "proj",
        path: projectDir,
        branch: "not a git repository",
        ahead: 0,
        uncommittedFiles: [],
        defaultAgent: "codex",
        addedAt: 1,
      },
    ],
    sessions: [
      seedSession("s-ready", "ready"),
      seedSession("s-done", "complete"),
      seedSession("s-working", "working"),
      seedSession("s-oc-working", "working", "opencode"),
    ],
    processes: [],
    workflows: [],
  }),
);
process.env.HOME = home;
// os.homedir() reads USERPROFILE on Windows, not HOME; without this the
// tests would write into the real ~/.ade workspace.
process.env.USERPROFILE = home;
process.env.PATH = `${binDir}${path.delimiter}${process.env.PATH}`;
process.env.FAKE_CLI_LOG = invocations;

const { handle, start, _setAgentsForTest, _getSessionForTest } = await import("./ade-local.mjs");
const { callApi } = await import("./api-request.test-helper.mjs");
await start();
const call = async (urlPath, body, remoteAddress = "::ffff:127.0.0.1") => {
  const res = await callApi(handle, {
    url: `http://127.0.0.1:3000${urlPath}`,
    body,
    remoteAddress,
  });
  return { status: res.status, json: await res.json() };
};
async function waitFor(check, what) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const settled = (id) => {
  const s = _getSessionForTest(id);
  return s && !s.pid && ["ready", "blocked", "stopped"].includes(s.status) ? s : null;
};
const turnArgs = (agent) =>
  readFileSync(invocations, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter(
      (inv) =>
        inv.agent === agent &&
        (inv.args[0] === "exec" ||
          inv.args.includes("-p") ||
          (inv.args.includes("--mode") && inv.args[inv.args.indexOf("--mode") + 1] === "rpc")),
    )
    .map((inv) => inv.args);

// Pin seeded agents so background CLI probes cannot race the route assertions.
_setAgentsForTest(seedAgents);

test("boot recovery stops the seeded interrupted sessions", () => {
  assert.equal(_getSessionForTest("s-working").status, "stopped");
  assert.equal(_getSessionForTest("s-oc-working").status, "stopped");
});

test("session created with options stores them and maps flags onto the CLI argv", async () => {
  _setAgentsForTest(seedAgents);
  const created = await call("/api/sessions", {
    projectId: "p1",
    agentId: "codex",
    request: "build a quiet landing page",
    criteria: "",
    model: "gpt-5.5",
    effort: "high",
    speed: "fast",
    permission: "plan",
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.effort, "high");
  assert.equal(created.json.speed, "fast");
  assert.equal(created.json.permission, "plan");
  assert.equal(created.json.model, "gpt-5.5");
  await waitFor(() => settled(created.json.id), "the turn");
  const [args] = turnArgs("codex");
  assert.ok(args.includes("-m"));
  assert.ok(args.includes("gpt-5.5"));
  assert.ok(args.includes('model_reasoning_effort="high"'));
  assert.ok(args.includes('service_tier="fast"'));
  assert.ok(args.includes("read-only"));
});

test("session creation rejects an invalid effort with 400", async () => {
  _setAgentsForTest(seedAgents);
  const res = await call("/api/sessions", {
    projectId: "p1",
    agentId: "codex",
    request: "build something nice",
    model: "gpt-5.5",
    effort: "ultra",
  });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /effort/i);
});

test("options endpoint refuses completed sessions with 409", async () => {
  const res = await call("/api/sessions/s-done/options", {
    effort: "high",
    model: "gpt-5.5",
  });
  assert.equal(res.status, 409);
  assert.match(res.json.error, /Reopen this session before changing/i);
});

test("options endpoint updates next-turn fields on a ready session", async () => {
  const res = await call("/api/sessions/s-ready/options", {
    model: "gpt-5.5",
    effort: "low",
    permission: "plan",
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.effort, "low");
  assert.equal(res.json.permission, "plan");
  assert.equal(res.json.model, "gpt-5.5");
  const persisted = JSON.parse(readFileSync(workspaceFile, "utf8"));
  const session = persisted.sessions.find((s) => s.id === "s-ready");
  assert.equal(session.effort, "low");
  assert.equal(session.permission, "plan");
});

test("agent capabilities endpoint returns optionCapabilities for a model", async () => {
  const res = await call("/api/agents/codex/capabilities?model=gpt-5.5");
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.efforts, ["low", "medium", "high"]);
  assert.deepEqual(res.json.speeds, ["fast"]);
  assert.deepEqual(res.json.permissions, ["plan", "build", "approve", "full"]);
  assert.ok(res.json.permissionNotes.build);
  assert.ok(res.json.permissionNotes.plan);
});

test("optional built-in command overrides persist and win the next update", async () => {
  const echo = path.join(binDir, "echo-update");
  writeFileSync(echo, "#!/bin/sh\necho overridden\n");
  chmodSync(echo, 0o755);
  try {
    const patched = await callApi(handle, {
      url: "http://127.0.0.1:3000/api/agents/codex/commands",
      method: "PATCH",
      body: { updateArgv: [echo] },
      remoteAddress: "::ffff:127.0.0.1",
    });
    assert.equal(patched.status, 200);
    const body = await patched.json();
    assert.deepEqual(body.commands.updateArgv, [echo]);
    _setAgentsForTest([
      {
        ...seedAgents[0],
        updateArgv: [echo],
      },
    ]);
    const started = await call("/api/agents/codex/update", {});
    assert.equal(started.status, 200);
    assert.equal(started.json.command, echo);
    let finished;
    for (let i = 0; i < 200; i++) {
      const job = await call("/api/agents/codex/harness");
      if (job.json.status !== "running") {
        finished = job.json;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(finished?.status, "succeeded");
  } finally {
    rmSync(echo, { force: true });
    await callApi(handle, {
      url: "http://127.0.0.1:3000/api/agents/codex/commands",
      method: "PATCH",
      body: { updateArgv: [] },
      remoteAddress: "::ffff:127.0.0.1",
    });
    _setAgentsForTest(seedAgents);
  }
});

test("an unknown-path Codex still updates with ADE's official npm installer", async () => {
  const npm = path.join(binDir, "npm");
  writeFileSync(npm, '#!/bin/sh\necho "npm $*"\n');
  chmodSync(npm, 0o755);
  try {
    _setAgentsForTest(seedAgents);
    const started = await call("/api/agents/codex/update", {});
    assert.equal(started.status, 200);
    assert.match(started.json.command, /npm install -g/);
    assert.match(started.json.command, /@openai\/codex@latest/);
    let finished;
    for (let i = 0; i < 200; i++) {
      const job = await call("/api/agents/codex/harness");
      if (job.json.status !== "running") {
        finished = job.json;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(finished?.status, "succeeded");
  } finally {
    rmSync(npm, { force: true });
    _setAgentsForTest(seedAgents);
  }
});

test("a Homebrew-managed agent updates with its detected formula or cask", async () => {
  const brew = path.join(binDir, "brew");
  writeFileSync(brew, '#!/bin/sh\necho "brew $*"\n');
  chmodSync(brew, 0o755);
  try {
    _setAgentsForTest([
      {
        ...seedAgents[0],
        installMethod: "brew",
        brewItem: { kind: "cask", name: "codex" },
        harness: { install: "npm install -g @openai/codex", update: "brew upgrade --cask codex" },
      },
    ]);
    const started = await call("/api/agents/codex/update", {});
    assert.equal(started.status, 200);
    assert.equal(started.json.command, "brew upgrade --cask codex");
    let finished;
    for (let i = 0; i < 200; i++) {
      const job = await call("/api/agents/codex/harness");
      if (job.json.status !== "running") {
        finished = job.json;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(finished?.status, "succeeded");
    assert.deepEqual(finished.output, ["brew upgrade --cask codex"]);
    // A package identity ADE cannot validate never becomes an update command.
    _setAgentsForTest([
      {
        ...seedAgents[0],
        installMethod: "brew",
        brewItem: { kind: "cask", name: "codex; whoami" },
        harness: { install: "npm install -g @openai/codex", update: "brew upgrade --cask codex" },
      },
    ]);
    const rejected = await call("/api/agents/codex/update", {});
    assert.equal(rejected.status, 409);
    assert.match(rejected.json.error, /Unable to verify how this agent is managed/);
  } finally {
    rmSync(brew, { force: true });
    _setAgentsForTest(seedAgents);
  }
});

test("harness routes refuse non-loopback peers with 403", async () => {
  for (const pathSuffix of ["install", "update", "harness", "commands"]) {
    const res = await callApi(handle, {
      url: `http://127.0.0.1:3000/api/agents/opencode/${pathSuffix}`,
      method: pathSuffix === "harness" ? "GET" : pathSuffix === "commands" ? "PATCH" : "POST",
      body: pathSuffix === "harness" ? undefined : {},
      remoteAddress: "203.0.113.8",
    });
    assert.equal(res.status, 403, `${pathSuffix} should be loopback-only`);
  }
});

test("harness update is 409 while that agent has a working session", async () => {
  _setAgentsForTest(seedAgents);
  const gate = path.join(home, "gate-harness");
  process.env.FAKE_CLI_SCENARIO = "gate";
  process.env.FAKE_CLI_GATE = gate;
  try {
    const created = await call("/api/sessions", {
      projectId: "p1",
      agentId: "pi",
      request: "keep working for a while",
    });
    assert.equal(created.status, 201);
    await waitFor(() => turnArgs("pi").length, "the pi turn to start");
    const res = await call("/api/agents/pi/update", {});
    assert.equal(res.status, 409);
    assert.match(res.json.error, /running|working|verifying|task/i);
    await call(`/api/sessions/${created.json.id}/stop`, {});
    await waitFor(() => settled(created.json.id), "the stop");
  } finally {
    writeFileSync(gate, "");
    delete process.env.FAKE_CLI_SCENARIO;
  }
});

test("an in-app update completes and prevents tasks from launching during installation", async () => {
  _setAgentsForTest(seedAgents);
  const created = await call("/api/sessions", {
    projectId: "p1",
    agentId: "pi",
    request: "Prepare the task",
  });
  assert.equal(created.status, 201);
  await waitFor(() => settled(created.json.id), "the initial turn");
  _setAgentsForTest(seedAgents);
  const gate = path.join(home, "npm-update-gate");
  const pi = path.join(binDir, "pi");
  const previousPi = readFileSync(pi, "utf8");
  writeFileSync(
    pi,
    `#!/bin/sh
if [ "$1" = "update" ]; then
  while [ ! -f "$FAKE_NPM_GATE" ]; do sleep 0.05; done
  echo updated
  exit 0
fi
${previousPi}`,
  );
  chmodSync(pi, 0o755);
  process.env.FAKE_NPM_GATE = gate;
  try {
    const started = await call("/api/agents/pi/update", {});
    assert.equal(started.status, 200);
    assert.equal(started.json.status, "running");
    const followup = await call(`/api/sessions/${created.json.id}/messages`, {
      text: "Continue work",
    });
    assert.equal(followup.status, 409);
    assert.match(followup.json.error, /update to finish/);
    const next = await call("/api/sessions", {
      projectId: "p1",
      agentId: "pi",
      request: "Start another task",
    });
    assert.equal(next.status, 409);
    assert.match(next.json.error, /update to finish/);
    writeFileSync(gate, "");
    let done;
    for (let i = 0; i < 200; i++) {
      const response = await call("/api/agents/pi/harness");
      if (response.json.status !== "running") {
        done = response.json;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(done?.status, "succeeded");
    assert.deepEqual(done.output, ["updated"]);
    const resumed = await call(`/api/sessions/${created.json.id}/messages`, {
      text: "Continue work",
    });
    assert.equal(resumed.status, 200);
    await waitFor(() => settled(created.json.id), "the follow-up after updating");
  } finally {
    writeFileSync(gate, "");
    delete process.env.FAKE_NPM_GATE;
    writeFileSync(pi, previousPi);
    chmodSync(pi, 0o755);
  }
});

test("pacman/AUR updates spawn the user-level npm installer and never sudo", async () => {
  const npm = path.join(binDir, "npm");
  writeFileSync(npm, '#!/bin/sh\necho "npm $*"\n');
  chmodSync(npm, 0o755);
  try {
    _setAgentsForTest([
      {
        ...seedAgents[0],
        installMethod: "pacman",
        pacmanPkg: "codex",
        installPath: "/usr/bin/codex",
        userNpmPrefix: path.join(home, ".npm-global"),
      },
    ]);
    const started = await call("/api/agents/codex/update", {});
    assert.equal(started.status, 200);
    assert.match(started.json.command, /npm install -g/);
    assert.doesNotMatch(started.json.command, /sudo/);
    assert.match(started.json.command, /--prefix/);
    let finished;
    for (let i = 0; i < 200; i++) {
      const job = await call("/api/agents/codex/harness");
      if (job.json.status !== "running") {
        finished = job.json;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(finished?.status, "succeeded");
  } finally {
    rmSync(npm, { force: true });
    _setAgentsForTest(seedAgents);
  }
});

test("mise-managed Codex updates with mise upgrade --global --no-prune", async () => {
  const mise = path.join(binDir, "mise");
  writeFileSync(mise, '#!/bin/sh\necho "mise $*"\n');
  chmodSync(mise, 0o755);
  try {
    _setAgentsForTest([
      {
        ...seedAgents[0],
        installMethod: "mise",
        miseTool: "codex",
        installPath: path.join(home, ".local", "share", "mise", "shims", "codex"),
      },
    ]);
    const started = await call("/api/agents/codex/update", {});
    assert.equal(started.status, 200);
    assert.equal(started.json.command, "mise upgrade --global --no-prune codex");
    let finished;
    for (let i = 0; i < 200; i++) {
      const job = await call("/api/agents/codex/harness");
      if (job.json.status !== "running") {
        finished = job.json;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(finished?.status, "succeeded");
    assert.deepEqual(finished.output, ["mise upgrade --global --no-prune codex"]);
  } finally {
    rmSync(mise, { force: true });
    _setAgentsForTest(seedAgents);
  }
});

test("workflows CRUD round-trip persists to the workspace file", async () => {
  const listed = await call("/api/workflows");
  assert.equal(listed.status, 200);
  assert.ok(Array.isArray(listed.json.workflows));
  assert.ok(listed.json.workflows.some((w) => w.id === "builtin-design-workshop"));

  const created = await call("/api/workflows", {
    name: "Ship notes",
    description: "Draft release notes",
    prompt: "Write release notes for the latest changes.",
    permission: "plan",
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.workflow.name, "Ship notes");
  assert.equal(created.json.workflow.builtIn, false);
  assert.match(created.json.workflow.id, /^wf-/);

  const updated = await call(`/api/workflows/${created.json.workflow.id}`, {
    name: "Ship notes v2",
    description: "Draft release notes",
    prompt: "Write tighter release notes.",
    permission: "plan",
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.workflow.name, "Ship notes v2");

  const persisted = JSON.parse(readFileSync(workspaceFile, "utf8"));
  assert.ok(Array.isArray(persisted.workflows));
  assert.equal(persisted.workflows.length, 1);
  assert.equal(persisted.workflows[0].name, "Ship notes v2");

  const deleted = await call(`/api/workflows/${created.json.workflow.id}/delete`, {});
  assert.equal(deleted.status, 200);
  const after = JSON.parse(readFileSync(workspaceFile, "utf8"));
  assert.equal(after.workflows.length, 0);
});

test("documents endpoint lists fixture Markdown files", async () => {
  mkdirSync(path.join(projectDir, "docs"), { recursive: true });
  const readme = path.join(projectDir, "README.md");
  const guide = path.join(projectDir, "docs", "guide.md");
  writeFileSync(readme, "# readme\n");
  writeFileSync(guide, "# guide\n");
  const tReadme = new Date("2024-01-01T00:00:00Z");
  const tGuide = new Date("2024-06-01T00:00:00Z");
  utimesSync(readme, tReadme, tReadme);
  utimesSync(guide, tGuide, tGuide);

  const res = await call("/api/editor/p1/documents");
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.json.documents));
  assert.deepEqual(
    res.json.documents.map((d) => d.path),
    ["docs/guide.md", "README.md"],
  );
  assert.equal(res.json.documents[0].name, "guide.md");
});

// On exit, not in test.after(): ADE's last workspace save can land after the tests end.
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
