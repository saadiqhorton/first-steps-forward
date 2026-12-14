// "Update ADE" on a server with kept Customize changes: the new base is installed, then Customize's
// own updater re-applies the kept changes (scripted agent, real git and checks), and ADE restarts
// into the result only when that worked. Injected: the npm registry, a fake `npm`, the agent, and
// the launcher. HOME is remapped before anything could resolve ADE's data dir.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import http from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tempDir, git, makeStockRepo } from "./customize/fixture.test-helper.mjs";

/**
 * ADE's restart is Customize's switch's job once it is handed off, and it runs a moment after
 * the update settles. Wait for it (bounded) instead of reading it one tick too early, which
 * failed under a loaded full run.
 */
async function restartsOnce(h, ms = 10_000) {
  const until = Date.now() + ms;
  while (h.restarts.length === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
  return h.restarts;
}

const home = tempDir("ade-selfcust-home-");
process.env.HOME = home;
process.env.USERPROFILE = home;
const { createCustomize } = await import("./customize/index.mjs");
const { createSelfUpdate } = await import("./self-update.mjs");
const { runCommand } = await import("./spawn.mjs");

const waitFor = async (check, what, ms = 30000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
};
const write = (rel, text) => (dir) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), text);
};
/** A new release of the stock fixture: its files at HEAD, a new version, then `edit`. */
function release(root, version, edit) {
  const dir = tempDir("ade-release-");
  execFileSync("sh", ["-c", 'git -C "$1" archive HEAD | tar -x -C "$2"', "sh", root, dir]);
  const manifest = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ ...manifest, version }));
  edit?.(dir);
  return dir;
}

/** Customize with one kept change, a fake global ADE install, a registry offering 1.3.0, and ADE's updater on top. */
async function harness({ newRelease }) {
  const dataDir = tempDir("ade-selfcust-data-");
  const root = makeStockRepo();
  const env = {};
  const run = async (bin, args, opts = {}) => {
    if (bin === "npm" && args[0] === "ci") {
      mkdirSync(path.join(opts.cwd, "node_modules"), { recursive: true });
      return { code: 0, stdout: "", stderr: "" };
    }
    return runCommand(bin, args, opts);
  };
  const sessions = new Map();
  const started = [];
  let n = 0;
  const deps = {
    startSession: async (input) => {
      started.push(input);
      const session = {
        id: `u${++n}`,
        projectId: input.projectId,
        status: "working",
        messages: [],
      };
      sessions.set(session.id, session);
      return session;
    },
    sendMessage: async (session) => void (session.status = "working"),
    stopSession: async (session) => void (session.status = "stopped"),
    getSession: (id) => sessions.get(id),
    isBusy: (session) => session.status === "working",
  };
  const restarts = [];
  const launcher = () => ({ running: null, restart: () => void restarts.push(1) });
  let ids = 0;
  const customize = createCustomize({
    dataDir,
    appState: { projects: [], sessions: [] },
    saveApp: async () => {},
    deps,
    sourceRoot: root,
    env,
    run,
    id: () => `c${++ids}`,
    checkTimeout: 60000,
    launcher,
    switching: { poll: 20 },
  });
  await customize.init();
  await customize.startSetup();
  await customize.idle();
  const created = await customize.createChange({ request: "Add a fourth line", agentId: "codex" });
  const session = sessions.get(created.sessionId);
  write("src/feature.txt", "one\ntwo\nthree\nfour\n")(customize.paths.source);
  session.status = "ready";
  customize.onTurnEnd(session);
  await waitFor(async () => (await customize.status()).changes[0].status === "ready", "ready");
  await customize.keep(created.id);
  await customize.idle();

  // ADE's own install and the registry; `npm install -g` makes the new release the installed one.
  const adeRoot = path.join(
    dataDir,
    "global",
    "lib",
    "node_modules",
    "@dezignerdrugz",
    "first-steps-forward",
  );
  mkdirSync(path.join(adeRoot, "bin"), { recursive: true });
  const setInstalled = (v) => {
    writeFileSync(path.join(adeRoot, "package.json"), JSON.stringify({ version: v }));
    writeFileSync(path.join(adeRoot, "bin", "fsf.mjs"), "process.exit(0)\n");
  };
  setInstalled("1.2.3");
  const releaseDir = newRelease(root);
  const installs = [];
  const npmRun = async (bin, args, opts) => {
    if (args[0] === "root")
      return { code: 0, stdout: path.dirname(path.dirname(adeRoot)) + "\n", stderr: "" };
    if (args[0] === "install") {
      const v = args[2].split("@").pop();
      installs.push(v);
      setInstalled(v);
      // What a newer npm package means to Customize: a newer stock source.
      if (v === "1.3.0") env.FSF_SELF_STOCK_SOURCE = releaseDir;
      else delete env.FSF_SELF_STOCK_SOURCE;
      return { code: 0, stdout: "", stderr: "" };
    }
    return run(bin, args, opts);
  };
  const registry = http.createServer((req, res) => res.end(JSON.stringify({ version: "1.3.0" })));
  await new Promise((r) => registry.listen(0, "127.0.0.1", r));
  test.after(() => registry.close());
  const selfUpdate = createSelfUpdate({
    dataDir,
    sessions: () => [],
    launcher,
    customize,
    root: adeRoot,
    version: "1.2.3",
    env: { FSF_UPDATE_REGISTRY: `http://127.0.0.1:${registry.address().port}` },
    run: npmRun,
    smoke: async () => ({ ok: true }),
    poll: 20,
  });
  const finishTurn = async (edit, index = 0) => {
    const live = await waitFor(
      () => [...sessions.values()].filter((s) => s.projectId === "ade-self-update")[index],
      "an update session",
    );
    edit?.(customize.paths.updateWork);
    live.status = "ready";
    customize.onTurnEnd(live);
  };
  const state = async () => (await selfUpdate.status()).state;
  const reach = (want) => waitFor(async () => (await state()) === want, `state ${want}`);
  /** Two agent attempts that leave the conflict markers: the update needs you. */
  const toNeedsYou = async () => {
    await selfUpdate.refresh();
    assert.equal((await selfUpdate.start()).ok, true);
    await finishTurn();
    await waitFor(
      async () => (await customize.status()).update?.status === "applying" && started.length >= 2,
      "second turn",
    );
    const live = [...sessions.values()].find((s) => s.projectId === "ade-self-update");
    await waitFor(() => live.status === "working", "working again");
    live.status = "ready";
    customize.onTurnEnd(live);
    await reach("needs-you");
    return (await selfUpdate.status()).customize;
  };
  return {
    customize,
    selfUpdate,
    root,
    restarts,
    installs,
    started,
    sessions,
    state,
    reach,
    finishTurn,
    toNeedsYou,
    source: customize.paths.source,
    env,
  };
}

const conflicting = (root) =>
  release(root, "1.3.0", write("src/feature.txt", "one\ntwo\nthree\nfour but different\n"));
const RESOLVED = "one\ntwo\nthree\nfour but different\nfour\n";

test("kept changes are re-applied onto the new version by Customize, then ADE restarts into it", async () => {
  const h = await harness({
    newRelease: (root) => release(root, "1.3.0", write("src/other.txt", "new in 1.3.0\n")),
  });
  const before = await h.selfUpdate.refresh();
  assert.equal(before.hasKeptChanges, true);
  assert.equal(before.updateAvailable, true);
  assert.equal((await h.selfUpdate.start()).ok, true);
  await h.selfUpdate.settled();
  assert.deepEqual(h.installs, ["1.3.0"]);
  const after = await h.selfUpdate.status();
  assert.equal(after.state, "restarting", "handed to Customize's switch and the launcher");
  assert.deepEqual(await restartsOnce(h), [1]);
  assert.equal(after.customize.status, "done");
  assert.equal(after.customize.to, "1.3.0");
  // The new base with the kept change intact, and a build of it is what ADE restarts into.
  assert.equal(
    readFileSync(path.join(h.source, "src", "feature.txt"), "utf8"),
    "one\ntwo\nthree\nfour\n",
  );
  assert.equal(readFileSync(path.join(h.source, "src", "other.txt"), "utf8"), "new in 1.3.0\n");
  assert.equal(git(h.source, "log", "-1", "--format=%s", "stock"), "FSF 1.3.0");
  assert.equal(git(h.source, "rev-list", "--count", "stock..mine"), "1");
  assert.equal(
    h.started.filter((s) => s.projectId === "ade-self-update").length,
    0,
    "no agent was needed",
  );
});

test("a change that can't be re-applied needs you; Let the agent try again resolves it, then ADE restarts", async () => {
  const h = await harness({ newRelease: conflicting });
  const view = await h.toNeedsYou();
  assert.equal(view.status, "needs-you");
  assert.match(view.changes[0].reason, /conflicts with FSF 1\.3\.0/);
  assert.deepEqual(h.restarts, [], "never restarts while it needs you");
  await h.customize.retryUpdate(view.changes[0].id);
  await h.finishTurn(write("src/feature.txt", RESOLVED), 1);
  await h.selfUpdate.settled();
  assert.equal((await h.selfUpdate.status()).state, "restarting");
  assert.deepEqual(await restartsOnce(h), [1]);
  assert.equal(readFileSync(path.join(h.source, "src", "feature.txt"), "utf8"), RESOLVED);
});

test("Update without it: the change is left out and ADE restarts into the new version", async () => {
  const h = await harness({ newRelease: conflicting });
  const view = await h.toNeedsYou();
  await h.customize.skipUpdate(view.changes[0].id);
  await h.selfUpdate.settled();
  assert.equal((await h.selfUpdate.status()).state, "restarting");
  assert.deepEqual(await restartsOnce(h), [1]);
  assert.equal(
    readFileSync(path.join(h.source, "src", "feature.txt"), "utf8"),
    "one\ntwo\nthree\nfour but different\n",
  );
  assert.equal((await h.customize.status()).changes[0].status, "removed");
});

test("Stay on the current version: nothing restarts and the previous version is put back", async () => {
  const h = await harness({ newRelease: conflicting });
  await h.toNeedsYou();
  await h.customize.stayOnCurrent();
  await h.selfUpdate.settled();
  const s = await h.selfUpdate.status();
  assert.equal(s.state, "idle");
  assert.deepEqual(s.outcome, { stayed: "1.2.3" });
  assert.equal(s.installedVersion, "1.2.3");
  assert.deepEqual(h.installs, ["1.3.0", "1.2.3"]);
  assert.deepEqual(h.restarts, []);
  assert.equal(s.customize, null);
  assert.equal(
    readFileSync(path.join(h.source, "src", "feature.txt"), "utf8"),
    "one\ntwo\nthree\nfour\n",
  );
});
