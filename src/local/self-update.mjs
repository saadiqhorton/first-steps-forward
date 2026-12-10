// Updating ADE itself, for ADE Desktop's "Update ADE on <server>". Customize ADE's updater
// (customize/update.mjs) only re-applies kept changes onto a newer ADE that is already installed;
// it never fetches one. This is the missing half, per install type:
//   - global npm install: ask the npm registry, `npm install -g @dezignerdrugz/ade@<v>`;
//   - project-local npm install: the same, `npm install` inside that project;
//   - git checkout (self-update-git.mjs): `git pull --ff-only` only when clean and not ahead,
//     `npm ci` when the lockfile changed, `npm run build`, put back on failure;
//   - npx: nothing to install. The registry is still asked, and the status says the update is
//     a restart through `npx @dezignerdrugz/ade@latest` (`updateBy: "restart-npx"`), which ADE
//     Desktop does for an npx ADE on its own computer.
// Then, with kept Customize changes, Customize's own updater re-applies them onto the new base
// (its agent, its checks) and its switch restarts ADE into the result; with none, ADE restarts
// through the same launcher "Restart ADE" uses. Both wait until no agent is working.
// Everything outside is injected.
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions } from "./customize/update.mjs";
import { backupWorkspace, busySessions } from "./customize/switch.mjs";
import { selfPaths } from "./customize/paths.mjs";
import { runCommand, spawnCommand, stopProcess } from "./spawn.mjs";
import { ephemeralPort } from "./ports.mjs";
import { gitFetch, gitStatus, gitUpdate, shortSha } from "./self-update-git.mjs";

export const PACKAGE = "@dezignerdrugz/ade";
export const DEFAULT_REGISTRY = "https://registry.npmjs.org";
// How long an answer is trusted. The registry is one small GET, so a version published since
// the last check shows up within half an hour; `git fetch` for a checkout is heavier.
export const REGISTRY_CHECK_EVERY_MS = 30 * 60 * 1000;
export const GIT_CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const SEMVER = /^\d+\.\d+\.\d+$/;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tail = (text, n = 8) =>
  String(text ?? "")
    .trim()
    .split(/\r?\n/)
    .slice(-n)
    .join("\n");

/** The line that says what went wrong (first "Error"), else the last lines. */
const why = (text, n = 4) => {
  const lines = String(text ?? "")
    .trim()
    .split(/\r?\n/);
  const at = lines.findIndex((l) => /\b\w*Error\b/.test(l));
  return at >= 0 ? lines.slice(at, at + n).join("\n") : tail(text, n);
};

const real = (p) => fs.realpath(p).catch(() => path.resolve(p));
const exists = (p) =>
  fs.stat(p).then(
    () => true,
    () => false,
  );
const readVersion = async (dir) => {
  try {
    const v = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")).version;
    return typeof v === "string" ? v : "";
  } catch {
    return "";
  }
};

/** Whether `dir`'s package.json lists ADE as a dependency: only then is it ADE's project. */
const listsAde = async (dir) => {
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8"));
    return !!(pkg?.dependencies?.[PACKAGE] || pkg?.devDependencies?.[PACKAGE]);
  } catch {
    return false;
  }
};

/**
 * How this ADE was installed, and so whether it can update itself.
 * @returns {Promise<{ kind: "npm"|"project"|"checkout"|"npx"|"unknown", canUpdate: boolean, message: string|null, projectDir?: string }>}
 */
export async function detectInstall({ root, npm, run, env }) {
  if (await exists(path.join(root, ".git")))
    return { kind: "checkout", canUpdate: true, message: null };
  const resolved = await real(root);
  const parts = resolved.split(path.sep);
  if (parts.includes("_npx"))
    return {
      kind: "npx",
      canUpdate: false,
      message: `This ADE runs through npx: it updates when it starts again with \`npx ${PACKAGE}@latest\` on its computer.`,
    };
  const global = await run(npm, ["root", "-g"], { timeout: 15_000, env });
  const globalRoot = global.code === 0 ? global.stdout.trim().split(/\r?\n/).pop() : "";
  if (globalRoot && (await real(path.join(globalRoot, PACKAGE))) === resolved)
    return { kind: "npm", canUpdate: true, message: null };
  const at = parts.lastIndexOf("node_modules");
  if (at > 0) {
    const projectDir = parts.slice(0, at).join(path.sep) || path.sep;
    if (await listsAde(projectDir))
      return { kind: "project", canUpdate: true, message: null, projectDir };
  }
  return {
    kind: "unknown",
    canUpdate: false,
    message: "ADE can't tell how it was installed. Update ADE the way you installed it.",
  };
}

/**
 * @param {{
 *   dataDir: string,
 *   sessions: () => any[],
 *   flush?: () => Promise<unknown> | unknown,
 *   launcher?: () => { restart: (() => unknown) | null, command?: string },
 *   customize?: { status: () => Promise<any>, checkForUpdate: () => Promise<any>, restart: () => Promise<any>, stayOnCurrent: () => Promise<any> } | null,
 *   root?: string,
 *   version: string,
 *   env?: NodeJS.ProcessEnv,
 *   fetchImpl?: typeof fetch,
 *   run?: typeof runCommand,
 *   now?: () => number,
 *   poll?: number,
 *   installTimeout?: number,
 *   smoke?: (root: string, target?: string) => Promise<{ ok: boolean, output?: string }>,
 *   smokeTimeout?: number,
 * }} options
 */
export function createSelfUpdate({
  dataDir,
  sessions,
  flush = async () => {},
  launcher = () => ({ restart: null }),
  customize = null,
  root = process.env.ADE_STOCK_ROOT || fileURLToPath(new URL("../../", import.meta.url)),
  version,
  env = process.env,
  fetchImpl = fetch,
  run = (bin, args, opts = {}) => runCommand(bin, args, { killGroup: true, ...opts }),
  now = () => Date.now(),
  poll = 1000,
  installTimeout = 600_000,
  smoke,
  smokeTimeout = 30_000,
}) {
  const npm = env.ADE_UPDATE_NPM || "npm";
  const registry = (env.ADE_UPDATE_REGISTRY || DEFAULT_REGISTRY).replace(/\/+$/, "");
  // Really start the new install's server on an ephemeral loopback port (never 3100) with a
  // throwaway HOME, wait for /api/hello to name the target version, then stop it.
  const checkSmoke =
    smoke ??
    (async (dir, target) => {
      let scratch = null;
      let child = null;
      try {
        await fs.mkdir(dataDir, { recursive: true });
        scratch = await fs.mkdtemp(path.join(dataDir, "update-smoke-"));
        const port = await ephemeralPort();
        let output = "";
        let exited = null;
        child = spawnCommand(
          process.execPath,
          [
            path.join(dir, "bin", "ade.mjs"),
            "--stock",
            "--port",
            String(port),
            "--host",
            "127.0.0.1",
          ],
          {
            cwd: dir,
            env: {
              ...env,
              HOME: scratch,
              USERPROFILE: scratch,
              PORT: String(port),
              ADE_LAUNCH_QUIET: "1",
              ADE_SUPERVISED: "",
              ADE_HOST: "",
              ADE_TOKEN: "",
            },
            stdio: ["ignore", "pipe", "pipe"],
            shell: false,
            detached: process.platform !== "win32",
          },
        );
        for (const stream of [child.stdout, child.stderr]) stream?.on("data", (d) => (output += d));
        child.on("error", (e) => (exited = `could not start: ${e.message}`));
        child.on("close", (code) => (exited ??= `exited with code ${code}`));
        const deadline = Date.now() + smokeTimeout;
        let seen = "";
        while (Date.now() < deadline) {
          if (exited) return { ok: false, output: `${exited}: ${why(output)}` };
          try {
            const res = await fetchImpl(`http://127.0.0.1:${port}/api/hello`, {
              signal: AbortSignal.timeout(1500),
            });
            const hello = res.ok ? await res.json() : null;
            if (hello?.ade) {
              seen = hello.version;
              if (!target || hello.version === target) return { ok: true };
              return { ok: false, output: `its server reports ${seen}, not ${target}` };
            }
          } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- not listening yet
          await delay(100);
        }
        return { ok: false, output: tail(`its server did not answer in time\n${output}`, 4) };
      } catch (error) {
        return { ok: false, output: error?.message ?? String(error) };
      } finally {
        if (child) stopProcess(child);
        // eslint-disable-next-line ade/no-swallowed-error -- @type {Awaited<ReturnType<typeof detectInstall>> | null}
        if (scratch) await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
      }
    });
  /** @type {Awaited<ReturnType<typeof detectInstall>> | null} */
  let install = null;
  let latest = null;
  let checkedAt = null;
  let checkError = null;
  let checking = null;
  let job = null;
  let starting = false;
  let work = { state: "idle", target: null, error: null, waitingFor: 0, outcome: null };
  const set = (patch) => (work = { ...work, ...patch });

  const kind = async () => (install ??= await detectInstall({ root, npm, run, env }));
  const restartHint = (info) =>
    info.kind === "checkout"
      ? `cd "${root}" && ${env.ADE_COMMAND || "node scripts/start-local.mjs"}`
      : env.ADE_COMMAND || "ade";

  async function fetchLatest() {
    const response = await fetchImpl(`${registry}/${PACKAGE.replace("/", "%2f")}/latest`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`The npm registry answered ${response.status}.`);
    const found = (await response.json())?.version;
    if (typeof found !== "string" || !SEMVER.test(found))
      throw new Error("The npm registry sent no usable version.");
    return found;
  }

  /** Ask the registry (npx too), or `git fetch` for a checkout; never for an unknown install. */
  async function check({ force = false } = {}) {
    const info = await kind();
    if (!info.canUpdate && info.kind !== "npx") return;
    const every = info.kind === "checkout" ? GIT_CHECK_EVERY_MS : REGISTRY_CHECK_EVERY_MS;
    const fresh = checkedAt !== null && now() - checkedAt < every;
    if (fresh && !force) return;
    if (checking) return checking;
    checking = (async () => {
      try {
        if (info.kind === "checkout") {
          const g = await gitStatus({ run, root, env });
          // Nothing to fetch from without a branch and upstream; the status says why.
          const fetched = g.ok && g.upstream ? await gitFetch({ run, root, env }) : { ok: true };
          checkError = fetched.ok ? null : `Couldn't check for a newer ADE: ${fetched.error}`;
        } else {
          latest = await fetchLatest();
          checkError = null;
        }
      } catch (error) {
        checkError = `Couldn't check for a newer ADE: ${error?.message ?? error}`;
      } finally {
        checkedAt = now();
        checking = null;
      }
    })();
    return checking;
  }

  const customizeView = async () => {
    try {
      return customize ? await customize.status() : null;
    } catch {
      return null;
    }
  };
  const keptChanges = (cs) =>
    cs?.setup?.status === "ready" && cs.changes.some((c) => c.status === "kept");

  async function status() {
    const info = await kind();
    const base = {
      version,
      kind: info.kind,
      canUpdate: info.canUpdate,
      message: info.message,
      checkedAt: checkedAt === null ? null : new Date(checkedAt).toISOString(),
      checkError,
      canRestart: !!launcher().restart,
      restartHint: restartHint(info),
      // How a newer version gets here: /api/update/start, or (npx) starting it again with @latest.
      updateBy: info.kind === "npx" ? "restart-npx" : info.canUpdate ? "install" : null,
    };
    const cs = await customizeView();
    const custom = {
      customize: cs?.update ?? null,
      hasKeptChanges: !!keptChanges(cs),
    };
    if (info.kind === "checkout") {
      const g = await gitStatus({ run, root, env });
      if (!g.ok)
        return {
          ...base,
          ...custom,
          canUpdate: false,
          message: g.refusal,
          installedVersion: "",
          latest: null,
          latestLabel: null,
          updateAvailable: false,
          ...work,
        };
      // A dirty tree or local commits matter only when there is something to pull.
      const shown = g.refusal && (g.hard || g.behind > 0) ? g.refusal : null;
      return {
        ...base,
        ...custom,
        canUpdate: !shown,
        message: shown,
        installedVersion: shortSha(g.head),
        latest: g.upstreamHead ? shortSha(g.upstreamHead) : null,
        latestLabel: g.behind > 0 ? `${g.behind} new commit${g.behind === 1 ? "" : "s"}` : null,
        updateAvailable: !shown && g.behind > 0,
        git: { branch: g.branch, upstream: g.upstream, ahead: g.ahead, behind: g.behind },
        ...work,
      };
    }
    const installed = (await readVersion(root)) || version;
    return {
      ...base,
      ...custom,
      installedVersion: installed,
      latest,
      latestLabel: latest,
      updateAvailable:
        (info.canUpdate || info.kind === "npx") &&
        !!latest &&
        compareVersions(latest, installed) > 0,
      ...work,
    };
  }

  const failed = (error) => set({ state: "failed", error });

  /** Wait for no agent to be working, then restart through the launcher. */
  async function restartWhenIdle(info) {
    set({ state: "waiting", waitingFor: busySessions(sessions()) });
    for (;;) {
      const busy = busySessions(sessions());
      if (busy !== work.waitingFor) set({ waitingFor: busy });
      if (!busy) break;
      await delay(poll);
    }
    // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
    await backupWorkspace(selfPaths(dataDir), now()).catch(() => {});
    set({ state: "restarting", waitingFor: 0 });
    await flush();
    try {
      await info.restart();
    } catch (error) {
      failed(`ADE is updated, but ADE could not restart: ${error?.message ?? error}`);
    }
  }

  /**
   * The new base is installed. With kept Customize changes, Customize's own updater re-applies them
   * (its agent resolves conflicts, its checks run) and its switch restarts ADE into the result,
   * only once that worked. A change that can't be re-applied leaves it "needs you": the choices
   * are Customize's own routes (/api/customize/update/retry|skip|stay), and this keeps watching.
   * "Stay" puts the previous version back.
   */
  async function afterInstall(info, previous, putBack) {
    const launch = launcher();
    const cs = await customizeView();
    if (!keptChanges(cs))
      return launch.restart ? restartWhenIdle(launch) : set({ state: "installed" });
    const started = await customize.checkForUpdate();
    if (!started.started && !["already updating", "up to date"].includes(started.reason))
      return failed(
        `ADE is updated, but your Customize changes could not be re-applied yet: ${started.reason}`,
      );
    // Same base version for Customize (a checkout pulled without a version bump): nothing to re-apply.
    if (!started.started && started.reason === "up to date")
      return launch.restart ? restartWhenIdle(launch) : set({ state: "installed" });
    let sawDone = false;
    let handedOff = false;
    for (;;) {
      const st = await customize.status();
      const u = st.update;
      if (!u) {
        // Customize cleared its attempt because the switch is restarting ADE: say so, rather than
        // leaving the last "reapplying" up while the launcher takes over.
        if (handedOff || (sawDone && st.switch?.status === "restarting"))
          return set({ state: "restarting", waitingFor: 0 });
        // "Stay on the current version": Customize forgot the attempt and will not offer it again.
        if (st.stayedOn && compareVersions(st.version, st.stayedOn) <= 0) {
          const back = putBack ? await putBack() : null;
          return set({
            state: "idle",
            error: back && !back.ok ? back.error : null,
            outcome: { stayed: previous },
          });
        }
        // Finished with nothing to switch to (every change left out): the new base itself is what ADE restarts into.
        return launch.restart ? restartWhenIdle(launch) : set({ state: "installed" });
      }
      if (u.status === "applying") set({ state: "reapplying" });
      else if (u.status === "needs-you") set({ state: "needs-you" });
      else if (u.status === "done") {
        sawDone = true;
        const sw = st.switch?.status ?? "idle";
        if (sw === "failed")
          return failed(
            `Your changes were re-applied to the new ADE, but its build failed: ${st.switch.error ?? "unknown error"}. ADE keeps running your previous version.`,
          );
        // Once Customize's switch has been asked to restart ADE, it is the launcher's job: ask once.
        if (handedOff && !["waiting", "failed"].includes(sw))
          return set({ state: "restarting", waitingFor: 0 });
        if (sw === "pending") {
          try {
            await customize.restart();
            handedOff = true;
          } catch {
            return set({ state: "installed" });
          }
        } else if (sw === "waiting")
          set({ state: "waiting", waitingFor: st.switch.waitingFor ?? 0 });
        else if (sw === "restarting") return set({ state: "restarting", waitingFor: 0 });
        else set({ state: "reapplying" });
      }
      await delay(poll);
    }
  }

  const npmInstallArgs = (info, v) => [
    "install",
    ...(info.kind === "npm" ? ["-g"] : []),
    `${PACKAGE}@${v}`,
    ...(env.ADE_UPDATE_REGISTRY ? ["--registry", registry] : []),
  ];

  async function runNpmJob(info, target, previous) {
    set({ state: "installing", target, error: null, outcome: null });
    const installTo = (v) =>
      run(npm, npmInstallArgs(info, v), {
        timeout: installTimeout,
        env,
        ...(info.projectDir ? { cwd: info.projectDir } : {}),
      });
    const done = await installTo(target);
    if (done.code !== 0) {
      // A half-finished install may have changed the folder: put the previous version back, and say so.
      const back = await installTo(previous);
      return failed(
        `npm ${done.timedOut ? "timed out installing" : "could not install"} ADE ${target}.\n${tail(done.stderr || done.stdout)}\nADE ${previous} was ${back.code === 0 ? "put back" : "NOT put back: " + tail(back.stderr || back.stdout, 3)}.`,
      );
    }
    const after = await readVersion(root);
    const probe =
      after === target
        ? await checkSmoke(root, target)
        : { ok: false, output: `It installed ${after || "nothing readable"}.` };
    if (!probe.ok) {
      const back = await installTo(previous);
      return failed(
        `ADE ${target} did not start${probe.output ? ` (${probe.output})` : ""}, so ADE ${previous} was ${back.code === 0 ? "put back" : "NOT put back: " + tail(back.stderr || back.stdout, 3)}.`,
      );
    }
    await afterInstall(info, previous, async () => {
      const back = await installTo(previous);
      return back.code === 0
        ? { ok: true }
        : {
            ok: false,
            error: `ADE ${previous} could not be put back: ${tail(back.stderr || back.stdout, 3)}`,
          };
    });
  }

  async function runGitJob(info, target, previous) {
    set({ state: "installing", target, error: null, outcome: null });
    const result = await gitUpdate({ run, root, npm, env, timeout: installTimeout });
    if (!result.ok) return failed(result.error);
    set({ target: shortSha(result.to) });
    // A checkout that was pulled stays pulled when the person picks "Stay": nothing is ever reset here.
    await afterInstall(info, previous, null);
  }

  return {
    status,
    /** `force` asks the registry (or the remote) now instead of trusting the last answer (at most 30 minutes old; 6 hours for git). */
    async refresh({ force = false } = {}) {
      await check({ force });
      return status();
    },
    /** @returns {Promise<{ ok: boolean, code?: number, error?: string, status: any }>} */
    async start() {
      // Claim the slot before the first await, so a second request in the same tick sees it.
      if (job || starting)
        return {
          ok: false,
          code: 409,
          error: "An update is already in progress.",
          status: await status(),
        };
      starting = true;
      try {
        return await begin();
      } finally {
        starting = false;
      }
    },
    /** Wait for an install in flight (tests). */
    async settled() {
      await job;
    },
  };

  async function begin() {
    {
      const info = await kind();
      if (!info.canUpdate)
        return { ok: false, code: 409, error: info.message, status: await status() };
      await check({ force: true });
      const now = await status();
      if (!now.canUpdate) return { ok: false, code: 409, error: now.message, status: now };
      if (info.kind === "checkout") {
        // The full set of refusals, even ones the status hides while nothing is behind.
        const g = await gitStatus({ run, root, env });
        if (g.refusal) return { ok: false, code: 409, error: g.refusal, status: now };
      }
      if (!now.updateAvailable)
        return {
          ok: false,
          code: 409,
          error: now.checkError ?? "ADE is already up to date.",
          status: now,
        };
      const run1 = info.kind === "checkout" ? runGitJob : runNpmJob;
      const mine = run1(info, now.latest, now.installedVersion)
        .catch((error) => set({ state: "failed", error: error?.message ?? String(error) }))
        .finally(() => {
          if (job === mine) job = null;
        });
      job = mine;
      await delay(0);
      return { ok: true, status: await status() };
    }
  }
}
