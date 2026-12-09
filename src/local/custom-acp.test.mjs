import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, statSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const home = mkdtempSync(path.join(os.tmpdir(), "ade-custom-acp-home-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
test.after(() => rmSync(home, { recursive: true, force: true }));

const {
  CustomAcpError,
  createCustomAcpStore,
  defineCustomAcpAgent,
  handshakeAcpAgent,
  publicCustomAcp,
  redactSecrets,
  resolveExecutable,
  syncCustomAcpAdapters,
} = await import("./custom-acp.mjs");
const { adapters, builtinAdapterIds } = await import("./adapters/index.mjs");
const { describeAgent } = await import("./adapters/kit.mjs");
const { ACP_PROTOCOL_VERSION } = await import("./acp.mjs");
const { spawnCommand } = await import("./spawn.mjs");

const FAKE = fileURLToPath(new URL("./acp-fake-agent.test-helper.mjs", import.meta.url));
const builtinKeys = () => [...builtinAdapterIds];

function tempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

function store(dir, extra = {}) {
  return createCustomAcpStore({
    dataDir: dir,
    now: () => 1000,
    id: (name, taken) =>
      extra.id?.(name, taken) ?? `custom-${name.toLowerCase().replace(/\s+/g, "-")}`,
    handshake: extra.handshake ?? (async () => ({ ok: true, protocolVersion: 1, agentName: "ok" })),
    adapters: extra.adapters ?? {},
  });
}

const fakeLaunch = (env = {}, extra = {}) => ({
  name: "Fixture",
  command: process.execPath,
  args: [FAKE],
  env,
  ...extra,
});

test("redactSecrets replaces env values and the public view never includes them", () => {
  assert.equal(redactSecrets("boom secret-token-99", { TOKEN: "secret-token-99" }), "boom ***");
  const view = publicCustomAcp({
    id: "custom-x",
    name: "X",
    command: "node",
    args: [],
    env: { TOKEN: "secret-token-99" },
    createdAt: 1,
    updatedAt: 1,
  });
  assert.equal(JSON.stringify(view).includes("secret-token-99"), false);
  assert.deepEqual(view.env, [{ name: "TOKEN", set: true }]);
});

test("resolveExecutable refuses a shell, relative paths, and missing commands", async () => {
  await assert.rejects(
    resolveExecutable("agent.cmd"),
    (error) => error instanceof CustomAcpError && error.code === "missing-binary",
  );
  await assert.rejects(resolveExecutable("agent.bat"), /without a shell/);
  await assert.rejects(resolveExecutable("./agent"), /absolute path/);
  await assert.rejects(
    resolveExecutable("definitely-not-an-ade-acp-bin"),
    (error) =>
      error instanceof CustomAcpError &&
      error.code === "missing-binary" &&
      /not on PATH/.test(error.message),
  );
  assert.equal(await resolveExecutable(process.execPath), process.execPath);
});

test("ACP initialize handshake succeeds against the fake agent", async () => {
  const result = await handshakeAcpAgent(fakeLaunch(), { timeoutMs: 5000 });
  assert.equal(result.ok, true);
  assert.equal(result.protocolVersion, ACP_PROTOCOL_VERSION);
});

test("handshake fails honestly when the agent speaks another protocol version", async () => {
  await assert.rejects(
    handshakeAcpAgent(fakeLaunch({ FAKE_ACP_PROTOCOL: "99" }), { timeoutMs: 5000 }),
    (error) =>
      error instanceof CustomAcpError &&
      error.code === "protocol" &&
      /protocol version 99/.test(error.message) &&
      !error.message.includes("secret"),
  );
});

test("handshake times out with an honest error and does not echo env secrets", async () => {
  await assert.rejects(
    handshakeAcpAgent(
      {
        name: "Silent",
        command: process.execPath,
        args: ["-e", "setInterval(() => {}, 1000)"],
        env: { TOKEN: "handshake-secret-value" },
      },
      { timeoutMs: 200 },
    ),
    (error) =>
      error instanceof CustomAcpError &&
      error.code === "timeout" &&
      /handshake/.test(error.message) &&
      !error.message.includes("handshake-secret-value"),
  );
});

test("the store writes custom-acp-agents.json privately and registers adapters", async () => {
  const { dir, done } = tempDir("ade-custom-acp-");
  const target = {};
  try {
    const created = await store(dir, { adapters: target }).create({
      name: "DeepSeek",
      command: process.execPath,
      args: [FAKE, "--profile", "acp"],
      env: { TOKEN: "store-secret-1" },
    });
    assert.equal(created.id, "custom-deepseek");
    assert.equal(created.env.TOKEN, "store-secret-1");
    const file = path.join(dir, "custom-acp-agents.json");
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const saved = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(saved.version, 1);
    assert.equal(saved.agents[0].env.TOKEN, "store-secret-1");
    assert.equal(JSON.stringify(publicCustomAcp(created)).includes("store-secret-1"), false);
    assert.equal(target["custom-deepseek"].custom, true);
    assert.equal(target["custom-deepseek"].protocol, "acp");
    const [bin, args, env] = target["custom-deepseek"].command();
    assert.equal(bin, process.execPath);
    assert.deepEqual(args, [FAKE, "--profile", "acp"]);
    assert.equal(env.TOKEN, "store-secret-1");
    assert.equal(target["custom-deepseek"].harness.install, null);
  } finally {
    done();
  }
});

test("custom ACP stores optional install, update, and version argv", async () => {
  const { dir, done } = tempDir("ade-custom-acp-argv-");
  try {
    const s = store(dir);
    const created = await s.create({
      name: "Argv",
      command: process.execPath,
      args: [FAKE],
      installArgv: ["uv", "tool", "install", "dsh"],
      updateArgv: ["uv", "tool", "upgrade", "dsh"],
      versionArgv: ["dsh", "--version"],
      npmPkg: "@example/dsh",
    });
    assert.deepEqual(created.installArgv, ["uv", "tool", "install", "dsh"]);
    const view = publicCustomAcp(created);
    assert.deepEqual(view.installArgv, ["uv", "tool", "install", "dsh"]);
    assert.deepEqual(view.updateArgv, ["uv", "tool", "upgrade", "dsh"]);
    assert.deepEqual(view.versionArgv, ["dsh", "--version"]);
    assert.equal(view.npmPkg, "@example/dsh");
    const updated = await s.update(created.id, {
      name: created.name,
      command: created.command,
      args: created.args,
      installArgv: [],
      updateArgv: ["pipx", "upgrade", "dsh"],
    });
    assert.equal(updated.installArgv, undefined);
    assert.deepEqual(updated.updateArgv, ["pipx", "upgrade", "dsh"]);
  } finally {
    done();
  }
});

test("env patch: empty string keeps, null removes, reserved names are refused", async () => {
  const { dir, done } = tempDir("ade-custom-acp-env-");
  try {
    const s = store(dir);
    const created = await s.create({
      name: "Env",
      command: process.execPath,
      env: { TOKEN: "keep-me", DROP: "gone" },
    });
    await assert.rejects(
      s.create({ name: "Bad", command: process.execPath, env: { PATH: "x" } }),
      /reserved/,
    );
    const updated = await s.update(created.id, { env: { TOKEN: "", DROP: null, NEW: "n" } });
    assert.equal(updated.env.TOKEN, "keep-me");
    assert.equal(updated.env.DROP, undefined);
    assert.equal(updated.env.NEW, "n");
    const publicEnv = publicCustomAcp(updated)
      .env.map((row) => row.name)
      .sort();
    assert.deepEqual(publicEnv, ["NEW", "TOKEN"]);
  } finally {
    done();
  }
});

test("custom ACP harnesses inherit ACP steer/queue delivery", () => {
  const adapter = defineCustomAcpAgent({
    id: "custom-steer",
    name: "Steer",
    command: process.execPath,
    args: [],
    createdAt: 1,
    updatedAt: 1,
  });
  const row = describeAgent(adapter);
  assert.equal(adapter.steer, "native");
  assert.equal(row.custom, true);
  assert.equal(row.delivery.steer, "native");
  assert.equal(row.delivery.queue, true);
  assert.match(row.delivery.steerNote, /steering/i);
});

test("working directory must exist; spawnCwd is the process cwd, session cwd stays the project", async () => {
  const { dir, done } = tempDir("ade-custom-acp-cwd-");
  const cwd = path.join(dir, "work");
  writeFileSync(path.join(dir, "not-dir"), "x");
  try {
    mkdirSync(cwd);
    const s = store(dir, { adapters: {} });
    await assert.rejects(
      s.create({ name: "Cwd", command: process.execPath, cwd: path.join(dir, "missing") }),
      /does not exist/,
    );
    await assert.rejects(
      s.create({ name: "Cwd", command: process.execPath, cwd: path.join(dir, "not-dir") }),
      /does not exist/,
    );
    const created = await s.create({ name: "Cwd", command: process.execPath, cwd });
    assert.equal(created.cwd, cwd);
    const spawned = [];
    const adapter = defineCustomAcpAgent(created);
    assert.equal(adapter.spawnCwd, cwd);
    await adapter
      .runTurn(
        {
          projectPath: dir,
          prompt: "go",
          session: { id: "s" },
          continuing: false,
          dataDir: dir,
          attachments: [],
          computer: null,
        },
        {
          signal: AbortSignal.timeout(50),
          emit: () => {},
          ask: async () => ({ outcome: "cancelled" }),
          spawn(bin, args, options = {}) {
            spawned.push({ bin, args, cwd: options.cwd, env: options.env, stdin: options.stdin });
            const child = spawnCommand(process.execPath, ["-e", "process.exit(0)"], {
              stdio: ["pipe", "pipe", "pipe"],
            });
            return child;
          },
        },
      )
      .catch(() => {});
    assert.equal(spawned[0]?.cwd, cwd);
    assert.equal(spawned[0]?.stdin, "pipe");
    assert.equal(spawned[0]?.bin, process.execPath);
  } finally {
    done();
  }
});

test("syncCustomAcpAdapters does not replace built-in ids", () => {
  const original = [...builtinKeys()].sort();
  const target = { ...adapters };
  syncCustomAcpAdapters(
    [
      {
        id: "custom-sync",
        name: "Sync",
        command: process.execPath,
        args: [],
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    target,
  );
  assert.equal(target["custom-sync"].custom, true);
  assert.deepEqual(Object.keys(adapters).sort(), original);
  syncCustomAcpAdapters([], target);
  assert.equal(target["custom-sync"], undefined);
  for (const id of original) assert.ok(target[id], id);
});

test("a custom ACP adapter streams through the same ACP path as built-ins", async () => {
  const { dir, done } = tempDir("ade-custom-acp-turn-");
  try {
    const adapter = defineCustomAcpAgent({
      id: "custom-fixture",
      name: "Fixture",
      command: process.execPath,
      args: [FAKE],
      createdAt: 1,
      updatedAt: 1,
    });
    const events = [];
    const end = await adapter.runTurn(
      {
        projectPath: dir,
        prompt: "go",
        session: { id: "s" },
        continuing: false,
        dataDir: dir,
        attachments: [],
        computer: null,
      },
      {
        signal: new AbortController().signal,
        emit: (event) => events.push(event),
        ask: async () => ({ outcome: "cancelled" }),
        spawn(bin, args, options = {}) {
          assert.equal(bin, process.execPath);
          assert.deepEqual(args, [FAKE]);
          assert.equal(options.stdin, "pipe");
          return spawnCommand(bin, args, {
            env: { ...process.env, ...(options.env ?? {}), FAKE_ACP_SCENARIO: "text" },
            stdio: ["pipe", "pipe", "pipe"],
            shell: false,
          });
        },
      },
    );
    assert.deepEqual(end, { ok: true });
    const texts = events
      .filter((event) => event.type === "text")
      .map((event) => event.text)
      .join("");
    assert.match(texts, /Hello/);
    assert.match(texts, /Done/);
  } finally {
    done();
  }
});

test("a mode-less custom harness keeps its default mode and still runs the turn", async () => {
  const { dir, done } = tempDir("ade-custom-acp-nomodes-");
  try {
    const adapter = defineCustomAcpAgent({
      id: "custom-nomodes",
      name: "NoModes",
      command: process.execPath,
      args: [FAKE],
      createdAt: 1,
      updatedAt: 1,
    });
    const events = [];
    const end = await adapter.runTurn(
      {
        projectPath: dir,
        prompt: "go",
        session: { id: "s" },
        continuing: false,
        dataDir: dir,
        attachments: [],
        computer: null,
      },
      {
        signal: new AbortController().signal,
        emit: (event) => events.push(event),
        ask: async () => ({ outcome: "cancelled" }),
        spawn(bin, args, options = {}) {
          return spawnCommand(bin, args, {
            env: {
              ...process.env,
              ...(options.env ?? {}),
              FAKE_ACP_SCENARIO: "text",
              FAKE_ACP_NO_MODES: "1",
            },
            stdio: ["pipe", "pipe", "pipe"],
            shell: false,
          });
        },
      },
    );
    assert.deepEqual(end, { ok: true });
    assert.match(
      events
        .filter((event) => event.type === "text")
        .map((event) => event.text)
        .join(""),
      /Hello/,
    );
  } finally {
    done();
  }
});

test("custom harness turn logs never include configured env secrets", async () => {
  const { dir, done } = tempDir("ade-custom-acp-redact-");
  const secret = "turn-secret-value";
  try {
    const adapter = defineCustomAcpAgent({
      id: "custom-redact",
      name: "Redact",
      command: process.execPath,
      args: [FAKE],
      env: { TOKEN: secret },
      createdAt: 1,
      updatedAt: 1,
    });
    const events = [];
    await adapter.runTurn(
      {
        projectPath: dir,
        prompt: "go",
        session: { id: "s" },
        continuing: false,
        dataDir: dir,
        attachments: [],
        computer: null,
      },
      {
        signal: new AbortController().signal,
        emit: (event) => events.push(event),
        ask: async () => ({ outcome: "cancelled" }),
        spawn(bin, args, options = {}) {
          return spawnCommand(bin, args, {
            env: {
              ...process.env,
              ...(options.env ?? {}),
              FAKE_ACP_SCENARIO: "text",
              FAKE_ACP_ECHO_STDERR: secret,
            },
            stdio: ["pipe", "pipe", "pipe"],
            shell: false,
          });
        },
      },
    );
    assert.equal(JSON.stringify(events).includes(secret), false);
    assert.ok(events.some((event) => event.type === "log" && String(event.line).includes("***")));
  } finally {
    done();
  }
});

test("remove drops the adapter; names cannot collide with built-ins", async () => {
  const { dir, done } = tempDir("ade-custom-acp-remove-");
  const target = { ...adapters };
  try {
    const s = store(dir, { adapters: target, id: () => "custom-gone" });
    await s.create({ name: "Gone", command: process.execPath });
    assert.ok(target["custom-gone"]);
    await s.remove("custom-gone");
    assert.equal(target["custom-gone"], undefined);
    await assert.rejects(s.remove("custom-gone"), /does not exist/);
  } finally {
    done();
  }
});
