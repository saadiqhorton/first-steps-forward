// @ts-check
// Custom ACP harnesses the user adds in ADE settings: a display name, command,
// argv, optional env and working directory. Stored in <dataDir>/custom-acp-agents.json
// (0600). Secrets in env live only there and in the spawned process; the public
// view and every error text omit them. Spawn is always an argv array (no shell).
// Handshake is ACP initialize (https://agentclientprotocol.com/protocol/initialization).
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ACP_PROTOCOL_VERSION, AcpError, createRpc } from "./acp.mjs";
import { acpComputerServers } from "./adapters/computer-tools.mjs";
import { defineAcpAgent } from "./adapters/kit.mjs";
import { adapters, builtinAdapterIds } from "./adapters/index.mjs";
import { STEER_NATIVE } from "./harness-delivery.mjs";
import { expandUserPath } from "./project-sources.mjs";
import { findOnPath, spawnCommand, stopProcess } from "./spawn.mjs";

const FILE_NAME = "custom-acp-agents.json";
const MAX_AGENTS = 20;
const MAX_ARGS = 100;
const MAX_ENV = 30;
const HANDSHAKE_MS = 15_000;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const RESERVED_ENV = /^(ADE_|CODEX_|LD_|DYLD_)|^(PATH|HOME|USERPROFILE|SHELL|NODE_OPTIONS)$/;
const METHOD_NOT_FOUND = -32601;

/**
 * @typedef {object} CustomAcpConfig
 * @property {string} id
 * @property {string} name
 * @property {string} command
 * @property {string[]} args
 * @property {Record<string, string>} [env]
 * @property {string} [cwd]
 * @property {string[]} [installArgv]
 * @property {string[]} [updateArgv]
 * @property {string[]} [versionArgv]
 * @property {string} [npmPkg]
 * @property {number} createdAt
 * @property {number} updatedAt
 */

export class CustomAcpError extends Error {
  /**
   * @param {string} message
   * @param {number} [status]
   * @param {string} [code] Stable id the UI maps onto a designed failure panel.
   */
  constructor(message, status = 400, code = "invalid") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);

function checkName(name) {
  const text = typeof name === "string" ? name.trim() : "";
  if (!text || text.length > 60)
    throw new CustomAcpError("Give the harness a name of 1 to 60 characters.");
  return text;
}

function checkCommand(command) {
  if (
    typeof command !== "string" ||
    !command.trim() ||
    command.length > 500 ||
    /[\0\r\n]/.test(command)
  )
    throw new CustomAcpError("Enter the command that starts the agent.");
  return command.trim();
}

function checkArgs(args) {
  if (args === undefined) return [];
  if (
    !Array.isArray(args) ||
    args.length > MAX_ARGS ||
    args.some((arg) => typeof arg !== "string" || arg.length > 2000 || arg.includes("\0"))
  )
    throw new CustomAcpError("Arguments must be a list of text values, one argv item each.");
  return args;
}

/** Optional full argv (executable first). `null` or `[]` clears a stored value. */
function checkOptionalArgv(value, label) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const args = checkArgs(value)
    .map((item) => item.trimEnd())
    .filter((item) => item.length > 0);
  if (!args.length) return null;
  if (!args[0].trim()) throw new CustomAcpError(`${label} needs an executable as the first item.`);
  return args;
}

function mergeOptionalArgv(input, current, label) {
  if (input === undefined) return current;
  return checkOptionalArgv(input, label) ?? undefined;
}

function checkNpmPkg(value) {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 214 || /[\0\s]/.test(value))
    throw new CustomAcpError("Package name must be a single package id, with no spaces.");
  return value;
}

/**
 * Apply a secret map patch: non-empty string sets, "" keeps, null removes.
 * @param {Record<string, string> | undefined} current
 * @param {unknown} patch
 */
function mergeEnv(current, patch) {
  if (patch === undefined) return { ...(current ?? {}) };
  if (!isObject(patch)) throw new CustomAcpError("Environment variables must be a name/value map.");
  const next = { ...(current ?? {}) };
  for (const [name, value] of Object.entries(/** @type {Record<string, unknown>} */ (patch))) {
    if (!ENV_NAME.test(name))
      throw new CustomAcpError("Environment variable names use letters, numbers and underscores.");
    if (RESERVED_ENV.test(name))
      throw new CustomAcpError(`"${name}" is reserved and cannot be set.`);
    if (value === null) delete next[name];
    else if (value === "") {
      /* keep */
    } else if (typeof value !== "string" || value.includes("\0") || value.length > 4000)
      throw new CustomAcpError("An environment value is not valid.");
    else next[name] = value;
  }
  if (Object.keys(next).length > MAX_ENV)
    throw new CustomAcpError("Too many environment variables.");
  return next;
}

async function checkCwd(value) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || /[\0\r\n]/.test(value) || value.length > 500)
    throw new CustomAcpError("Working directory must be a folder path.");
  const resolved = expandUserPath(value.trim(), os.homedir());
  if (!path.isAbsolute(resolved))
    throw new CustomAcpError("Working directory must be an absolute path.");
  try {
    const info = await fs.stat(resolved);
    if (!info.isDirectory()) throw new Error("not a directory");
  } catch {
    throw new CustomAcpError("Working directory does not exist.");
  }
  return resolved;
}

function slugFromName(name) {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return slug || "agent";
}

function uniqueId(name, taken) {
  const used = (id) => taken.has(id) || builtinAdapterIds.has(id);
  const base = `custom-${slugFromName(name)}`;
  if (!used(base)) return base;
  for (let n = 2; n < 1000; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, 48 - suffix.length)}${suffix}`;
    if (!used(candidate)) return candidate;
  }
  return `custom-${randomUUID().slice(0, 8)}`;
}

/** Replace env secret values in text so a failure cannot echo them. */
export function redactSecrets(text, env = {}) {
  let out = String(text ?? "");
  for (const value of Object.values(env)) {
    if (typeof value === "string" && value.length >= 4 && out.includes(value))
      out = out.split(value).join("***");
  }
  return out;
}

/** What the API and agent row may show: env names, never values. */
export function publicCustomAcp(config) {
  if (!config) return undefined;
  const { env, ...rest } = config;
  return {
    id: rest.id,
    name: rest.name,
    command: rest.command,
    args: rest.args ?? [],
    ...(rest.cwd ? { cwd: rest.cwd } : {}),
    ...(Array.isArray(rest.installArgv) ? { installArgv: rest.installArgv } : {}),
    ...(Array.isArray(rest.updateArgv) ? { updateArgv: rest.updateArgv } : {}),
    ...(Array.isArray(rest.versionArgv) ? { versionArgv: rest.versionArgv } : {}),
    ...(rest.npmPkg ? { npmPkg: rest.npmPkg } : {}),
    env: Object.keys(env ?? {}).map((name) => ({ name, set: !!env[name] })),
    createdAt: rest.createdAt,
    updatedAt: rest.updatedAt,
  };
}

/**
 * Resolve a user-supplied command to an executable. Names are looked up on
 * PATH; absolute paths are used as-is. Never passed through a shell.
 * @param {string} command
 * @param {{ which?: typeof findOnPath }} [deps]
 */
export async function resolveExecutable(command, { which = findOnPath } = {}) {
  const bin = checkCommand(command);
  if (/\.(?:cmd|bat)$/i.test(bin))
    throw new CustomAcpError(
      "Local ACP commands launch without a shell. For a Windows batch wrapper, configure the underlying executable and pass the script path as an argument.",
      400,
      "missing-binary",
    );
  if (bin.includes("/") || bin.includes("\\")) {
    if (!path.isAbsolute(bin))
      throw new CustomAcpError(
        "Use an executable name on PATH or an absolute path.",
        400,
        "missing-binary",
      );
    try {
      await fs.access(bin, fs.constants.X_OK);
      return bin;
    } catch {
      throw new CustomAcpError(`The executable "${bin}" is not available.`, 400, "missing-binary");
    }
  }
  const found = await which(bin);
  if (!found) throw new CustomAcpError(`"${bin}" is not on PATH.`, 400, "missing-binary");
  return found;
}

/**
 * ACP initialize handshake. Speaks the same JSON-RPC ADE uses for built-in ACP
 * agents. Does not authenticate; a later turn surfaces a real auth error.
 * @param {{ command: string, args?: string[], env?: Record<string, string>, cwd?: string, name?: string }} launch
 * @param {{ spawn?: typeof spawnCommand, which?: typeof findOnPath, timeoutMs?: number, clientVersion?: string }} [deps]
 */
export async function handshakeAcpAgent(launch, deps = {}) {
  const spawn = deps.spawn ?? spawnCommand;
  const timeoutMs = deps.timeoutMs ?? HANDSHAKE_MS;
  const name = launch.name || "Custom ACP agent";
  const resolved = await resolveExecutable(launch.command, { which: deps.which });
  const env = launch.env ?? {};
  const child = spawn(resolved, launch.args ?? [], {
    ...(launch.cwd ? { cwd: launch.cwd } : {}),
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
    shell: false,
  });
  const rpc = createRpc(child.stdout, child.stdin, {
    onRequest(method) {
      throw new AcpError(`ADE does not implement ${method}.`, METHOD_NOT_FOUND);
    },
    onNotification() {},
  });
  const fail = (error, code = "handshake") => {
    if (error instanceof CustomAcpError) return error;
    return new CustomAcpError(
      redactSecrets(error instanceof Error ? error.message : String(error), env),
      400,
      code,
    );
  };
  let finished = false;
  child.once("error", (error) => {
    if (!finished)
      rpc.close(fail(error, error && error.code === "ENOENT" ? "missing-binary" : "handshake"));
  });
  child.once("close", (code, signal) => {
    if (!finished)
      rpc.close(
        new CustomAcpError(
          `${name} exited (${signal ?? `code ${code}`}) before finishing the ACP handshake.`,
          400,
          "handshake",
        ),
      );
  });
  const timer = setTimeout(() => {
    rpc.close(
      new CustomAcpError(
        `${name} did not complete the ACP handshake within 15 seconds.`,
        400,
        "timeout",
      ),
    );
    try {
      child.kill("SIGTERM");
    } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- already gone
  }, timeoutMs);
  timer.unref?.();
  try {
    const init = await rpc.request("initialize", {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "ade", title: "ADE", version: deps.clientVersion ?? "0" },
    });
    finished = true;
    if (init?.protocolVersion !== ACP_PROTOCOL_VERSION)
      throw new CustomAcpError(
        `${name} speaks ACP protocol version ${init?.protocolVersion ?? "(none)"}; ADE supports version ${ACP_PROTOCOL_VERSION}.`,
        400,
        "protocol",
      );
    return {
      ok: true,
      protocolVersion: init.protocolVersion,
      agentName:
        typeof init.agentInfo?.title === "string"
          ? init.agentInfo.title
          : typeof init.agentInfo?.name === "string"
            ? init.agentInfo.name
            : name,
    };
  } catch (error) {
    finished = true;
    throw error instanceof CustomAcpError ? error : fail(error);
  } finally {
    finished = true;
    clearTimeout(timer);
    child.stdin?.end();
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGTERM");
        } catch {
          stopProcess(child);
        }
      }
    }, 1000).unref?.();
  }
}

/**
 * An ACP adapter for a user-supplied command. Runs through defineAcpAgent so
 * streaming, thinking, tool calls, cancel and errors match built-in ACP harnesses.
 * @param {CustomAcpConfig} config
 */
export function defineCustomAcpAgent(config) {
  const args = [...(config.args ?? [])];
  const env = () => ({ ...(config.env ?? {}) });
  const short = config.name.slice(0, 16);
  const adapter = defineAcpAgent({
    id: config.id,
    name: config.name,
    short,
    bin: config.command,
    order: 200,
    custom: true,
    customAcp: config,
    steer: STEER_NATIVE,
    steerNote:
      "This ACP agent injects a message into the current turn when it advertises steering. Otherwise ADE stops the turn and sends your message next.",
    ...(config.cwd ? { spawnCwd: config.cwd } : {}),
    signIn: {
      note: "This ACP agent uses its own sign-in. Environment variables you set here are passed to the process; ADE does not otherwise store its credentials.",
    },
    harness: {
      pkg: config.npmPkg || "",
      ...(Array.isArray(config.installArgv) && config.installArgv[0]
        ? { install: [config.installArgv[0], config.installArgv.slice(1)] }
        : { install: null }),
      ...(Array.isArray(config.updateArgv) && config.updateArgv[0]
        ? { update: [config.updateArgv[0], config.updateArgv.slice(1)] }
        : { update: null }),
      selfUpdates: false,
    },
    permissions: ["build", "plan"],
    permissionNotes: {
      build: "This ACP agent runs in ADE. Actions that need approval are asked here.",
      plan: "Plan is read-only. ADE declines edit and command requests.",
    },
    authMethod: "The agent's own sign-in, or environment variables you set here",
    authNote:
      "ADE does not collect this agent's provider tokens. Values you add as environment variables stay in ADE's data folder (mode 0600) and are passed to the process; they are never shown back in the UI.",
    installHint: "Added as a custom ACP command in ADE settings.",
    tools: "ACP agent tools and ADE's agent computer tools",
    modes: {
      build: ["default", "code", "acceptEdits", "agent"],
      plan: ["plan", "ask", "read"],
    },
    wireComputer(computer) {
      return { mcpServers: acpComputerServers(computer) };
    },
    async detectAuth() {
      return { signedIn: true };
    },
    command() {
      return [config.command, args, env()];
    },
  });
  const runTurn = adapter.runTurn.bind(adapter);
  adapter.runTurn = async (input, io) => {
    const secrets = config.env ?? {};
    try {
      return await runTurn(input, {
        ...io,
        emit(event) {
          io.emit(redactEvent(event, secrets));
        },
      });
    } catch (error) {
      if (error instanceof Error) error.message = redactSecrets(error.message, secrets);
      throw error;
    }
  };
  return adapter;
}

function redactEvent(event, env) {
  if (!event || typeof event !== "object") return event;
  const next = { ...event };
  for (const key of ["text", "line"]) {
    if (typeof next[key] === "string") next[key] = redactSecrets(next[key], env);
  }
  return next;
}

/** Drop previously registered custom adapters, then register `configs`. */
export function syncCustomAcpAdapters(configs, target = adapters) {
  for (const id of Object.keys(target)) {
    if (target[id]?.custom && !builtinAdapterIds.has(id)) delete target[id];
  }
  for (const config of configs) target[config.id] = defineCustomAcpAgent(config);
}

/**
 * @param {{ dataDir: string, now?: () => number, id?: (name: string, taken: Set<string>) => string, handshake?: typeof handshakeAcpAgent }} options
 */
export function createCustomAcpStore({
  dataDir,
  now = Date.now,
  id: allocateId = uniqueId,
  handshake = handshakeAcpAgent,
  adapters: target = adapters,
} = {}) {
  const file = path.join(dataDir, FILE_NAME);
  let queue = Promise.resolve();

  /** @returns {Promise<CustomAcpConfig[]>} */
  async function read() {
    let text;
    try {
      text = await fs.readFile(file, "utf8");
    } catch (/** @type {any} */ error) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(
        "custom-acp-agents.json is not valid JSON; fix or remove it in ADE's data folder.",
      );
    }
    return Array.isArray(data?.agents) ? data.agents : [];
  }

  async function write(agents) {
    await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ version: 1, agents }, null, 2), { mode: 0o600 });
    // eslint-disable-next-line ade/no-swallowed-error -- @template T @param {(agents: CustomAcpConfig[]) => Promise<{ agents?: CustomAcpConfig[], result: T }> | { agents?: CustomAcpConfig[], res…
    await fs.chmod(tmp, 0o600).catch(() => {});
    await fs.rename(tmp, file);
  }

  /** @template T @param {(agents: CustomAcpConfig[]) => Promise<{ agents?: CustomAcpConfig[], result: T }> | { agents?: CustomAcpConfig[], result: T }} change */
  function mutate(change) {
    const run = queue.then(async () => {
      const agents = await read();
      const outcome = await change(agents);
      if (outcome.agents) {
        await write(outcome.agents);
        syncCustomAcpAdapters(outcome.agents, target);
      }
      return outcome.result;
    });
    queue = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  async function validateLaunch(input, current) {
    const name = checkName(input.name ?? current?.name);
    const command = checkCommand(input.command ?? current?.command);
    const args = checkArgs(input.args ?? current?.args);
    const env = mergeEnv(current?.env, input.env);
    const cwd =
      input.cwd === undefined
        ? current?.cwd
        : input.cwd === null || input.cwd === ""
          ? undefined
          : await checkCwd(input.cwd);
    await resolveExecutable(command);
    await handshake({ command, args, env, cwd, name });
    const installArgv = mergeOptionalArgv(
      input.installArgv,
      current?.installArgv,
      "Install command",
    );
    const updateArgv = mergeOptionalArgv(input.updateArgv, current?.updateArgv, "Update command");
    const versionArgv = mergeOptionalArgv(
      input.versionArgv,
      current?.versionArgv,
      "Version command",
    );
    const npmPkg =
      input.npmPkg === undefined ? current?.npmPkg : (checkNpmPkg(input.npmPkg) ?? undefined);
    return { name, command, args, env, cwd, installArgv, updateArgv, versionArgv, npmPkg };
  }

  return {
    file,
    list: read,
    async listPublic() {
      return (await read()).map(publicCustomAcp);
    },
    async load() {
      const agents = await read();
      syncCustomAcpAdapters(agents, target);
      return agents;
    },
    async get(agentId) {
      return (await read()).find((item) => item.id === agentId);
    },
    /**
     * @param {Record<string, any>} input
     */
    create(input) {
      return mutate(async (agents) => {
        if (!isObject(input)) throw new CustomAcpError("Send the harness as a JSON object.");
        if (agents.length >= MAX_AGENTS)
          throw new CustomAcpError(`You can add at most ${MAX_AGENTS} custom ACP harnesses.`);
        const launch = await validateLaunch(input);
        const stamp = now();
        const taken = new Set(agents.map((item) => item.id));
        /** @type {CustomAcpConfig} */
        const agent = {
          id: allocateId(launch.name, taken),
          name: launch.name,
          command: launch.command,
          args: launch.args,
          ...(Object.keys(launch.env).length ? { env: launch.env } : {}),
          ...(launch.cwd ? { cwd: launch.cwd } : {}),
          ...(launch.installArgv ? { installArgv: launch.installArgv } : {}),
          ...(launch.updateArgv ? { updateArgv: launch.updateArgv } : {}),
          ...(launch.versionArgv ? { versionArgv: launch.versionArgv } : {}),
          ...(launch.npmPkg ? { npmPkg: launch.npmPkg } : {}),
          createdAt: stamp,
          updatedAt: stamp,
        };
        return { agents: [...agents, agent], result: agent };
      });
    },
    /**
     * @param {string} agentId
     * @param {Record<string, any>} input
     */
    update(agentId, input) {
      return mutate(async (agents) => {
        if (!isObject(input)) throw new CustomAcpError("Send the harness as a JSON object.");
        const index = agents.findIndex((item) => item.id === agentId);
        if (index < 0)
          throw new CustomAcpError("That custom ACP harness does not exist.", 404, "not-found");
        const current = agents[index];
        const launch = await validateLaunch(input, current);
        /** @type {CustomAcpConfig} */
        const agent = {
          ...current,
          name: launch.name,
          command: launch.command,
          args: launch.args,
          env: launch.env,
          cwd: launch.cwd,
          updatedAt: now(),
        };
        if (!Object.keys(agent.env ?? {}).length) delete agent.env;
        if (!agent.cwd) delete agent.cwd;
        for (const key of ["installArgv", "updateArgv", "versionArgv", "npmPkg"]) {
          if (launch[key]) agent[key] = launch[key];
          else delete agent[key];
        }
        const next = [...agents];
        next[index] = agent;
        return { agents: next, result: agent };
      });
    },
    remove(agentId) {
      return mutate((agents) => {
        if (!agents.some((item) => item.id === agentId))
          throw new CustomAcpError("That custom ACP harness does not exist.", 404, "not-found");
        return { agents: agents.filter((item) => item.id !== agentId), result: { ok: true } };
      });
    },
  };
}

const stores = new Map();

/** One store per data directory (production: ~/.ade). */
export function customAcpStore(dataDir) {
  let store = stores.get(dataDir);
  if (!store) {
    store = createCustomAcpStore({ dataDir });
    stores.set(dataDir, store);
  }
  return store;
}
