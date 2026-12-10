import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { runCommand as defaultRun } from "../spawn.mjs";
import { createGit } from "./git.mjs";
import { createStore } from "./store.mjs";
import { selfPaths, SELF_PROJECT_ID } from "./paths.mjs";
import { resolveStock } from "./source.mjs";
import { registerSelfProject, runSetup } from "./setup.mjs";
import { createPreviews } from "./preview.mjs";
import { createSwitch } from "./switch.mjs";
import { createUpdater, updateView } from "./update.mjs";
import { hashDeps } from "./builds.mjs";
import {
  CustomizeError,
  createChange,
  keepChange,
  onTurnEnd,
  removeChange,
  rerunChecks,
  undoChange,
  viewOf,
} from "./changes.mjs";

export { CustomizeError };

// Under the `ade` supervisor this ADE runs from a kept build, but the stock version
// is the one the supervisor itself was installed with (ADE_STOCK_ROOT).
const DEFAULT_ROOT =
  process.env.ADE_STOCK_ROOT || fileURLToPath(new URL("../../../", import.meta.url));

/**
 * The Customize ADE service: setup of a private copy of ADE's source and the
 * lifecycle of changes the agent makes in it. Everything outside is injected.
 * @param {{
 *   dataDir: string,
 *   appState: { projects: any[], deletedProjects?: Record<string, number> },
 *   saveApp: () => Promise<void>,
 *   emit?: (scope: string) => void,
 *   deps: {
 *     startSession: (input: object) => Promise<any>,
 *     sendMessage: (session: any, text: string) => Promise<any>,
 *     stopSession: (session: any) => Promise<any>,
 *     getSession: (id: string) => any,
 *     isBusy: (session: any) => boolean,
 *     listAgents?: () => { id: string, name?: string, installed?: boolean, signedIn?: boolean }[],
 *     listModels?: (agentId: string) => Promise<{ available?: boolean, completeCatalog?: boolean, models?: { id: string }[] }>,
 *   },
 *   sourceRoot?: string,
 *   env?: NodeJS.ProcessEnv,
 *   run?: typeof defaultRun,
 *   now?: () => number,
 *   id?: () => string,
 *   launcher?: () => import("./switch.mjs").LauncherInfo,
 *   checkTimeout?: number,
 *   preview?: Parameters<typeof createPreviews>[1],
 *   switching?: { poll?: number, buildTimeout?: number },
 * }} options
 *   `launcher` says whether something can restart ADE (the `ade` supervisor) and
 *   which kept version runs now; without one, the user restarts ADE themselves.
 */
export function createCustomize({
  dataDir,
  appState,
  saveApp,
  emit = () => {},
  deps,
  sourceRoot = DEFAULT_ROOT,
  env = process.env,
  // Checks, builds and installs run package scripts whose children must die
  // with them on timeout, or a hung test keeps a change "checking" forever.
  run = (bin, args, opts = {}) => defaultRun(bin, args, { killGroup: true, ...opts }),
  now = () => Date.now(),
  id = () => randomUUID(),
  launcher = () => ({ restart: null, running: null }),
  checkTimeout = 600_000,
  preview = {},
  switching = {},
}) {
  const paths = selfPaths(dataDir);
  const store = createStore(paths.state);
  const pipelines = new Map();
  let writes = Promise.resolve();
  let stock = null;
  let setupRun = null;
  /** @type {import("./store.mjs").emptyState extends () => infer T ? T : never} */
  let data = {
    setup: { status: "none" },
    changes: [],
    current: { stock: true, sha: null },
    switch: { status: "idle" },
    update: null,
  };

  const ctx = {
    paths,
    run,
    now,
    id,
    deps,
    appState,
    saveApp,
    checkTimeout,
    orphans: new Set(),
    get data() {
      return data;
    },
    git: createGit({ run, cwd: paths.source }),
    changed() {
      // eslint-disable-next-line ade/no-swallowed-error -- Every state change so far is on disk (before ADE is restarted)
      writes = writes.then(() => store.save(data)).catch(() => {});
      emit("customize");
    },
    /** Every state change so far is on disk (before ADE is restarted). */
    flush: () => writes,
    resolveStock: async (fresh = false) =>
      fresh || !stock ? (stock = await resolveStock({ sourceRoot, run, env })) : stock,
    /** Hash of the dependencies the copy's node_modules were installed from. */
    async installedDeps() {
      if (data.installedDeps) return data.installedDeps;
      const first = (await ctx.git(["rev-list", "--max-parents=0", "stock"])).stdout
        .trim()
        .split(/\r?\n/)[0];
      if (!first) return null;
      const show = async (name) => (await ctx.git(["show", `${first}:${name}`])).stdout;
      return hashDeps(await show("package.json"), await show("package-lock.json"));
    },
    pipeline: (changeId) => pipelines.get(changeId) ?? Promise.resolve(),
    enqueue(changeId, fn) {
      const next = (pipelines.get(changeId) ?? Promise.resolve()).then(fn).catch((error) => {
        const change = data.changes.find((item) => item.id === changeId);
        if (change && !["undone", "kept", "removed"].includes(change.status)) {
          change.status = "needs-you";
          change.reason = error?.message ?? String(error);
          change.updatedAt = new Date(now()).toISOString();
          ctx.changed();
        }
      });
      pipelines.set(changeId, next);
      return next;
    },
  };

  const previews = createPreviews(ctx, preview);
  ctx.previews = previews;
  const switcher = createSwitch(ctx, { launcher, ...switching });
  ctx.switcher = switcher;
  const updater = createUpdater(ctx);
  ctx.updater = updater;

  const runningSetup = () => data.setup.status === "running";

  return {
    paths,
    /** Load saved state; interrupted work becomes honest "needs you" / "failed" states. */
    async init() {
      data = await store.load();
      if (runningSetup())
        data.setup = {
          status: "failed",
          ...(data.setup.step ? { step: data.setup.step } : {}),
          error: "Setup was interrupted. Try again.",
        };
      for (const change of data.changes)
        if (["working", "checking", "fixing"].includes(change.status)) {
          change.status = "needs-you";
          change.reason = "ADE restarted while this was running.";
        }
      await previews.reset();
      if (data.setup.status === "ready") await registerSelfProject(ctx);
      await switcher.reconcile();
      ctx.changed();
      if (data.setup.status === "ready") {
        await updater.resume();
        // Is ADE newer than the copy? Looks in the background; failures are not the user's to handle.
        // eslint-disable-next-line ade/no-swallowed-error -- Is ADE newer than the copy? Looks in the background; failures are not the user's to handle
        void updater.check().catch(() => {});
      }
    },

    async status() {
      const found = await ctx.resolveStock();
      return {
        available: found.available,
        ...(found.available ? {} : { unavailableReason: found.reason }),
        version: found.version,
        setup: data.setup,
        changes: data.changes.filter((c) => c.status !== "undone").map((c) => viewOf(ctx, c)),
        current: data.current,
        switch: switcher.view(),
        update: updateView(data.update, (id) => data.changes.find((c) => c.id === id)?.agentId),
        /** The version the person chose to stay below ("Stay on the current version"), or null. */
        stayedOn: data.stayedOn ?? null,
      };
    },

    async startSetup() {
      const found = await ctx.resolveStock();
      if (!found.available) throw new CustomizeError(409, found.reason);
      if (data.setup.status === "ready" || runningSetup()) return data.setup;
      data.setup = {
        status: "running",
        step: "copy",
        progress: { done: 0, total: null, label: "Copying ADE's source" },
      };
      ctx.changed();
      setupRun = runSetup(ctx).finally(() => (setupRun = null));
      return data.setup;
    },

    createChange: (input) => createChange(ctx, input),
    rerunChecks: (changeId) => rerunChecks(ctx, changeId),
    keep: (changeId) => keepChange(ctx, changeId),
    undo: (changeId) => undoChange(ctx, changeId),
    remove: (changeId) => removeChange(ctx, changeId),
    /** Is a newer ADE than the copy's installed? Starts re-applying kept changes when it is. */
    checkForUpdate: () => updater.check(),
    retryUpdate: (changeId, choice) => updater.retry(changeId, choice),
    skipUpdate: (changeId) => updater.skip(changeId),
    stayOnCurrent: () => updater.stay(),
    /** "Restart ADE": wait for agents, back up the workspace, restart on the kept version. */
    restart: () => switcher.restart(),
    onTurnEnd: (session) => onTurnEnd(ctx, session),
    /** A new agent turn on a change's session: its preview no longer shows the latest work. */
    onTurnStart(session) {
      const change = data.changes.find((item) => item.sessionId === session.id);
      if (change && ["starting", "running"].includes(change.preview?.status))
        // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
        void previews.stop(change.id).catch(() => {});
    },
    startPreview: (changeId) => previews.start(changeId),
    async stopPreview(changeId) {
      const change = data.changes.find((item) => item.id === changeId);
      if (!change || change.status === "undone") throw new CustomizeError(404, "Change not found.");
      await previews.stop(changeId);
      return viewOf(ctx, change);
    },
    /** ADE is shutting down: stop previews now (synchronous). */
    shutdown: () => previews.shutdown(),
    isSelfProject: (projectId) => projectId === SELF_PROJECT_ID,

    /** Wait for setup, change pipelines and state writes (tests, shutdown). */
    async idle() {
      await Promise.all([setupRun, ...pipelines.values(), previews.settled(), updater.settled()]);
      await switcher.settled();
      await writes;
    },
  };
}
