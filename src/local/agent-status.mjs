import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { findOnPath as which, runCommand as run, spawnCommand as spawn } from "./spawn.mjs";
import { adapters } from "./adapters/index.mjs";
import { describeAgent } from "./adapters/kit.mjs";
import { clearModelsCache } from "./models.mjs";
import { validateOptions } from "./capabilities.mjs";
import { canAttemptAgent } from "../shared/agent-availability.mjs";
import {
  compareVersions,
  detectInstallMethod,
  latestVersion,
  createHarnessJobs,
  commandLine,
  miseUpdateCommand,
  npmGlobalBinFromRoot,
  prependPath,
} from "./harness.mjs";
import { applyHarnessPath, isSystemNpmPrefix, npmUserPrefix } from "./harness-path.mjs";
import { pacmanShadowMessage } from "./harness-arch.mjs";
import { brewUpdateCommand } from "./harness-brew.mjs";
import {
  canUpdateInApp,
  installCommandFor,
  installFromRow,
  manualUpdateMessage,
  updateCommandFor,
  updateSourceLabel,
} from "./harness-source.mjs";
import { harnessOverridesStore } from "./harness-overrides.mjs";

// A probe spawns ~17 processes, so the bootstrap poll only starts one this long after the last.
// Explicit refreshes (agentStatus called directly) ignore it.
const AGENT_PROBE_INTERVAL_MS = 60_000;

/**
 * Which agent CLIs are installed and signed in (`state.agents`, cached in
 * `dataDir`), their install/update jobs, and their model listings.
 * @param {{ state: { agents: any[] }, dataDir: string, emit: (scope: string) => void }} deps
 */
export function createAgentStatus({ state, dataDir, emit, harnessOverrides }) {
  const AGENTS_STATUS_FILE = path.join(dataDir, "agents-status.json");
  const overrides = harnessOverrides ?? harnessOverridesStore(dataDir);
  let probingAgents = false;
  let statusGeneration = 0;
  let cacheLoaded = false;
  let writeQueue = Promise.resolve();
  let probeQueue = Promise.resolve();
  let lastProbeStartedAt = 0;
  const now = () => Date.now();
  async function customCommandExists(bin) {
    if (typeof bin !== "string" || !bin) return false;
    if (bin.includes("/") || bin.includes("\\")) {
      try {
        await fs.access(bin);
        return true;
      } catch {
        return false;
      }
    }
    return !!(await which(bin));
  }
  async function versionOf(bin, args = ["--version"]) {
    const res = await run(bin, args, { timeout: 5000 });
    if (res.code !== 0) return null;
    const line = (res.stdout || res.stderr).trim().split(/\r?\n/)[0].slice(0, 100);
    return line || null;
  }

  function overlayHarness(adapter, described, install) {
    const update =
      install.method === "mise"
        ? (miseUpdateCommand(adapter, install.miseTool) ?? updateCommandFor(install, adapter))
        : install.method === "brew"
          ? brewUpdateCommand(install.brewItem)
          : updateCommandFor(install, adapter);
    const installCmd = installCommandFor(install, adapter) ?? adapter.harness?.install;
    return {
      ...described.harness,
      install: Array.isArray(installCmd)
        ? commandLine(installCmd)
        : described.harness?.install || "",
      update: Array.isArray(update) ? commandLine(update) : described.harness?.update || "",
    };
  }
  // The global npm root only changes when npm itself does, so one lookup serves every probe.
  // A failed lookup is retried, and a finished harness job clears it.
  let npmRootLookup = null;
  function npmRoot() {
    npmRootLookup ??= (async () => {
      const res = await run("npm", ["root", "-g"], { timeout: 5000 });
      if (res.code !== 0) return null;
      const root = (res.stdout || "").trim().split(/\r?\n/)[0]?.trim();
      return root || null;
    })()
      .catch(() => null)
      .then((root) => {
        if (!root) npmRootLookup = null;
        return root;
      });
    return npmRootLookup;
  }
  async function ensureNpmGlobalBinOnPath() {
    const root = await npmRoot();
    let bin = null;
    const listed = await run("npm", ["bin", "-g"], { timeout: 5000 });
    if (listed.code === 0) {
      const line = (listed.stdout || "").trim().split(/\r?\n/)[0]?.trim();
      if (line && path.isAbsolute(line)) bin = line;
    }
    bin ??= npmGlobalBinFromRoot(root);
    if (bin) prependPath(bin);
    await applyHarnessPath({
      env: process.env,
      npmRoot: root,
      run,
      login: false,
    });
  }
  let loginPathApplied = false;
  async function ensureLoginPathOnce() {
    if (loginPathApplied) return;
    loginPathApplied = true;
    // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
    await applyHarnessPath({ env: process.env, run, login: true }).catch(() => {});
  }
  async function userNpmPrefixIfNeeded() {
    const root = await npmRoot();
    if (!root) return npmUserPrefix(process.env.HOME || process.env.USERPROFILE);
    const unified = root.replace(/\\/g, "/");
    const fromRoot = unified.endsWith("/lib/node_modules")
      ? path.dirname(path.dirname(root))
      : path.basename(root) === "node_modules"
        ? path.dirname(root)
        : null;
    if (isSystemNpmPrefix(fromRoot))
      return npmUserPrefix(process.env.HOME || process.env.USERPROFILE);
    if (fromRoot) {
      try {
        await fs.access(fromRoot, fs.constants.W_OK);
      } catch {
        return npmUserPrefix(process.env.HOME || process.env.USERPROFILE);
      }
    }
    return null;
  }
  const harnessDetectDeps = {
    which: async (bin) => {
      if (typeof bin === "string" && (bin.includes("/") || bin.includes("\\"))) {
        try {
          await fs.access(bin);
          return bin;
        } catch {
          return null;
        }
      }
      return which(bin);
    },
    npmRoot,
    realpath: (p) => fs.realpath(p),
    readFile: (p) => fs.readFile(p, "utf8"),
    run,
    homedir: process.env.HOME || process.env.USERPROFILE,
  };
  const harnessJobs = createHarnessJobs({
    onChange: (job) => emit(`harness:${job.agentId}`),
    spawn,
    onFinished: () => {
      clearModelsCache(dataDir, Object.keys(adapters));
      npmRootLookup = null;
      ensureNpmGlobalBinOnPath()
        // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
        .catch(() => {})
        // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
        .then(() => run("mise", ["reshim"], { timeout: 5000 }).catch(() => {}))
        .then(() => agentStatus({ forceLatest: true }))
        // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
        .catch(() => {});
    },
  });

  function agentStatus(options = {}) {
    const next = probeQueue.then(() => runAgentStatus(options));
    // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
    probeQueue = next.catch(() => {});
    return next;
  }

  async function runAgentStatus({ forceLatest = false } = {}) {
    const generation = ++statusGeneration;
    lastProbeStartedAt = now();
    // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
    await ensureLoginPathOnce().catch(() => {});
    // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
    await ensureNpmGlobalBinOnPath().catch(() => {});
    const userPrefix = await userNpmPrefixIfNeeded().catch(() => null);
    const allOverrides = await overrides.list().catch(() => ({}));
    const results = await Promise.all(
      Object.values(adapters).map(async (adapter) => {
        const live = {
          ...adapter,
          platform: process.platform,
          ...(userPrefix ? { userNpmPrefix: userPrefix } : {}),
          ...(allOverrides[adapter.id] ? { harnessOverrides: allOverrides[adapter.id] } : {}),
        };
        const found = live.custom
          ? (await customCommandExists(live.bin))
            ? live.bin.includes("/") || live.bin.includes("\\")
              ? live.bin
              : await which(live.bin)
            : null
          : await which(live.bin);
        const versionArgv = live.customAcp?.versionArgv ?? live.harnessOverrides?.versionArgv;
        const versionLine = found
          ? await versionOf(
              Array.isArray(versionArgv) && versionArgv[0] ? versionArgv[0] : live.bin,
              Array.isArray(versionArgv) && versionArgv.length > 1
                ? versionArgv.slice(1)
                : ["--version"],
            )
          : null;
        const auth = found
          ? adapter.custom
            ? { signedIn: true }
            : await adapter.detectAuth(run)
          : { signedIn: false };
        const install = await detectInstallMethod(live, harnessDetectDeps);
        const described = describeAgent(live);
        const source = updateSourceLabel(install, live);
        const row = {
          ...described,
          // On PATH is installed (T3's rule). `--version` failing is not "missing".
          installed: !!found,
          // "codex-cli 0.158.0" and "2.1.307 (Claude Code)" both report the number.
          ...(versionLine
            ? {
                version:
                  versionLine.match(/\d+(?:\.\d+)+\S*/)?.[0] ?? versionLine.replace(/^.*?\s/, ""),
              }
            : {}),
          ...auth,
          carriesConversation: true,
          installMethod: install.method,
          ...(install.path ? { installPath: install.path } : {}),
          ...(install.pkg ? { npmPkg: install.pkg } : {}),
          ...(install.npmPrefix ? { npmPrefix: install.npmPrefix } : {}),
          ...(install.miseTool ? { miseTool: install.miseTool } : {}),
          ...(install.brewItem ? { brewItem: install.brewItem } : {}),
          ...(install.crate ? { crate: install.crate } : {}),
          ...(install.toolName ? { toolName: install.toolName } : {}),
          ...(install.updateArgv ? { updateArgv: install.updateArgv } : {}),
          ...(install.installArgv ? { installArgv: install.installArgv } : {}),
          ...(install.versionArgv ? { versionArgv: install.versionArgv } : {}),
          ...(install.pacmanPkg ? { pacmanPkg: install.pacmanPkg } : {}),
          ...(install.aurHelper ? { aurHelper: install.aurHelper } : {}),
          ...(userPrefix ? { userNpmPrefix: userPrefix } : {}),
          harness: overlayHarness(live, described, install),
          ...(source ? { installSource: source } : {}),
          ...(install.method === "pacman" || install.method === "aur"
            ? {
                installNote: pacmanShadowMessage(
                  live,
                  install,
                  userPrefix ? path.join(userPrefix, "bin", live.bin) : null,
                ),
              }
            : {}),
          ...(live.custom && install.method === "other" && !canUpdateInApp(install, live)
            ? { updateHint: manualUpdateMessage(install, live) }
            : {}),
        };
        return row;
      }),
    );
    if (generation !== statusGeneration) return state.agents;
    for (const row of results) {
      const previous = state.agents.find((agent) => agent.id === row.id);
      if (previous?.latestVersion && row.installed && canCheckLatest(row)) {
        row.latestVersion = previous.latestVersion;
        if (row.version && compareVersions(row.version, row.latestVersion) < 0)
          row.updateAvailable = true;
      }
    }
    state.agents = results;
    // The cache is stamped with when this probe finished. The latest-version writes below reuse it:
    // stamping them with their own, later time would push the next probe back each time one lands.
    const fetchedAt = Date.now();
    await writeAgentsStatus(results, fetchedAt);
    emit("agents");
    // Background, non-blocking latest-version checks — next bootstrap poll picks them up.
    const checks = results.map(async (agent) => {
      if (!canCheckLatest(agent)) return;
      const latest = await latestVersion(adapters[agent.id], run, {
        force: forceLatest,
        ...(agent.installMethod === "mise"
          ? { miseTool: agent.miseTool, installedVersion: agent.version }
          : {}),
        ...(agent.installMethod === "brew"
          ? { brewItem: agent.brewItem, installedVersion: agent.version }
          : {}),
        ...(agent.npmPkg ? { pkg: agent.npmPkg } : {}),
      });
      if (generation !== statusGeneration) return;
      const current = state.agents.find((a) => a.id === agent.id);
      if (!current) return;
      if (latest == null) {
        current.latestCheckFailed = true;
        await writeAgentsStatus(state.agents, fetchedAt);
        emit("agents");
        return;
      }
      delete current.latestCheckFailed;
      current.latestVersion = latest;
      if (current.version && compareVersions(current.version, latest) < 0)
        current.updateAvailable = true;
      else delete current.updateAvailable;
      await writeAgentsStatus(state.agents, fetchedAt);
      emit("agents");
    });
    await Promise.all(checks);
    return results;
  }

  function canCheckLatest(agent) {
    if (!agent?.installed) return false;
    if (agent.installMethod === "mise" || agent.installMethod === "brew") return true;
    const pkg = agent.npmPkg || adapters[agent.id]?.harness?.pkg;
    return typeof pkg === "string" && pkg.length > 0;
  }

  // Write-then-rename: a reader (another ADE instance, or this one restarting) must never see a
  // truncated file, which would parse as "no cache" and re-probe every CLI.
  async function writeAgentsStatus(agents, fetchedAt) {
    const snapshot = JSON.stringify({ fetchedAt, agents });
    writeQueue = writeQueue.then(() => writeSnapshot(snapshot));
    return writeQueue;
  }
  async function writeSnapshot(snapshot) {
    const tmp = `${AGENTS_STATUS_FILE}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
      await fs.writeFile(tmp, snapshot, { mode: 0o600 });
      await fs.rename(tmp, AGENTS_STATUS_FILE);
    } catch {
      // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
      await fs.rm(tmp, { force: true }).catch(() => {});
    }
  }

  /**
   * Fast path for the UI's 2-second bootstrap poll: return the last probed
   * agent status immediately (persisted under ~/.ade) and refresh the real
   * probes in the background — the next poll picks them up. Only the very
   * first bootstrap after the store is wiped pays the full probe latency.
   * A single background probe runs at a time, and none starts within
   * AGENT_PROBE_INTERVAL_MS of the last (this process's, or the cached file's
   * `fetchedAt` after a restart) so polls can't stampede CLIs.
   */
  async function bootstrapAgents() {
    let cached = null;
    try {
      cached = JSON.parse(await fs.readFile(AGENTS_STATUS_FILE, "utf8"));
    } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- What an agent is comes from its adapter, never from an older cache;
    if (!cacheLoaded && statusGeneration === 0 && cached?.agents) {
      // What an agent is comes from its adapter, never from an older cache;
      // only detection (installed, version, sign-in) is reused until the
      // background probe refreshes it. Agents without an adapter are dropped.
      state.agents = cached.agents
        .filter((agent) => adapters[agent.id])
        .map((agent) => {
          const adapter = adapters[agent.id];
          const description = describeAgent(adapter);
          const install = installFromRow(agent);
          const live = {
            ...adapter,
            platform: process.platform,
            ...(agent.userNpmPrefix ? { userNpmPrefix: agent.userNpmPrefix } : {}),
            ...(install.updateArgv || install.installArgv || install.versionArgv
              ? { harnessOverrides: install }
              : {}),
          };
          const command =
            agent.installMethod === "mise"
              ? miseUpdateCommand(live, agent.miseTool)
              : agent.installMethod === "brew"
                ? brewUpdateCommand(agent.brewItem)
                : updateCommandFor(install, live);
          const installCmd = installCommandFor(install, live) ?? live.harness?.install;
          const source = updateSourceLabel(install, live);
          return {
            ...agent,
            ...description,
            harness: {
              ...description.harness,
              install: Array.isArray(installCmd)
                ? commandLine(installCmd)
                : description.harness?.install || "",
              update: Array.isArray(command)
                ? commandLine(command)
                : description.harness?.update || "",
            },
            ...(source ? { installSource: source } : {}),
          };
        });
    }
    cacheLoaded = true;
    // Never make the project list wait on CLI version/auth probes. If there's
    // no cache yet, return the current (possibly empty) agent list; the normal
    // bootstrap poll picks up the probe result when it finishes.
    probeAgentsIfDue(Number(cached?.fetchedAt) || 0);
    return state.agents;
  }
  /** Starts a background probe unless one is running or one began within AGENT_PROBE_INTERVAL_MS. */
  function probeAgentsIfDue(fetchedAt = 0) {
    if (probingAgents || now() - Math.max(lastProbeStartedAt, fetchedAt) < AGENT_PROBE_INTERVAL_MS)
      return;
    probingAgents = true;
    agentStatus()
      // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
      .catch(() => {})
      .finally(() => {
        probingAgents = false;
      });
  }
  /**
   * An agent's model listing at its detected version. OpenCode may list models
   * without sign-in; its CLI remains responsible for actual availability.
   */
  function listAgentModels(agentId) {
    const agent = state.agents.find((a) => a.id === agentId);
    return adapters[agentId].listModels({
      run,
      version: agent?.version ?? "",
      cacheDir: dataDir,
      canProbe: canAttemptAgent(agent),
    });
  }
  /** Resolve and validate effort/speed/permission against the model's capability row. */
  async function resolveSessionOptions(agentId, modelId, options) {
    const listed = await listAgentModels(agentId);
    const modelRow =
      modelId && listed?.available
        ? (listed.models?.find((m) => m.id === modelId) ?? { id: modelId })
        : undefined;
    return validateOptions(adapters[agentId], options, modelRow);
  }
  return {
    harnessJobs,
    agentStatus,
    bootstrapAgents,
    probeAgentsIfDue,
    listAgentModels,
    resolveSessionOptions,
  };
}
