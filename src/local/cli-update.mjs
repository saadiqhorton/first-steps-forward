// `fsf update`: update FSF itself from the command line, reusing the self-update logic behind
// FSF Desktop's "Update FSF on <server>" (src/local/self-update.mjs) rather than a second path.
// FSF may already be running on this machine, with agents in it: then this asks that server
// (POST /api/update/check, POST /api/update/start) so the install and the restart happen there,
// once no agent is working, and nothing this command does cuts a turn off. With nothing running,
// the install is this process's own. `--check` only reports, and never installs or restarts.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_PORT } from "../shared/runtime-contract.mjs";
import { packageVersion } from "./remote.mjs";
import { createSelfUpdate } from "./self-update.mjs";

const PROBE_TIMEOUT_MS = 2000;
const CHECK_TIMEOUT_MS = 60_000;
const START_TIMEOUT_MS = 60_000;
const KIND = {
  npm: "installed with npm",
  project: "installed in a project",
  checkout: "a git checkout",
  npx: "run through npx",
};
const WORK = {
  installing: (s) => (s.target ? `Installing FSF ${s.target}...` : "Installing the newer FSF..."),
  waiting: (s) => `Waiting for ${s.waitingFor} agent${s.waitingFor === 1 ? "" : "s"} to finish...`,
  restarting: () => "Restarting FSF...",
  reapplying: () => "Re-applying the changes kept in Customize...",
  "needs-you": () => "The changes kept in Customize need you there; the update waits for them.",
  installed: (s) => `FSF ${s.target ?? s.latest ?? ""} is installed. Start FSF again to use it.`,
};

/**
 * The ports to look for a running FSF on: `--port`, else PORT, else the default. An explicit
 * PORT wins over the default, so PORT=0 in a test or a script never reaches a developer's FSF.
 * @param {{ port?: string, env?: NodeJS.ProcessEnv }} [options]
 * @returns {number[]} loopback ports to ask, in order
 */
export function candidatePorts({ port, env = process.env } = {}) {
  const asked = port ?? env.PORT;
  if (asked === undefined || asked === null || asked === "") return [DEFAULT_PORT];
  const number = Number(asked);
  return Number.isInteger(number) && number > 0 ? [number] : [];
}

async function call(fetchImpl, url, { method = "GET", token = "", timeout = PROBE_TIMEOUT_MS }) {
  const response = await fetchImpl(url, {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(timeout),
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, body };
}

/**
 * A running FSF on this machine, or null. Loopback peers need no token; FSF's own token is sent
 * when `dataDir` has one, the same handshake `fsf --remote` signs devices in with. Nothing is
 * created here: `--check` must not write to the data folder.
 * @param {{ ports: number[], dataDir: string, fetchImpl?: typeof fetch }} options
 * @returns {Promise<{ base: string, token: string } | null>}
 */
export async function findRunningServer({ ports, dataDir, fetchImpl = fetch }) {
  if (!ports.length) return null;
  const token = (
    await fs.readFile(path.join(dataDir, "remote-token"), "utf8").catch(() => "")
  ).trim();
  for (const port of ports) {
    const base = `http://127.0.0.1:${port}`;
    try {
      const hello = await call(fetchImpl, `${base}/api/hello`, { token });
      if (hello.ok && hello.body?.ade === true) return { base, token };
    } catch {
      // Nothing listening there: no FSF on that port.
    }
  }
  return null;
}

/**
 * What to tell the person: the version installed, how it was installed, whether anything is
 * newer, and the update in flight if there is one.
 * @param {any} status
 * @param {{ hint?: boolean }} [options] `hint` adds the command that installs it
 * @returns {string[]} lines, in reading order
 */
export function describeStatus(status, { hint = true } = {}) {
  const installed = status.installedVersion || status.version || "an unknown version";
  const lines = [`FSF ${installed} (${KIND[status.kind] ?? "installed"}).`];
  if (status.checkError) lines.push(status.checkError);
  else if (status.updateAvailable)
    lines.push(`A newer version is available: ${status.latestLabel ?? status.latest}.`);
  else if (status.canUpdate) lines.push("It is up to date.");
  if (status.message) lines.push(status.message);
  if (status.state === "failed" && status.error) lines.push(status.error);
  else if (WORK[status.state]) lines.push(WORK[status.state](status));
  if (hint && status.updateAvailable && status.updateBy === "install")
    lines.push("Run `fsf update` to install it.");
  return lines;
}

/** Ask the FSF that is already running: it owns the install, the launcher and the agents. */
async function updateRunningServer(server, { check, fetchImpl, log, error }) {
  let checked;
  try {
    checked = await call(fetchImpl, `${server.base}/api/update/check`, {
      method: "POST",
      token: server.token,
      timeout: CHECK_TIMEOUT_MS,
    });
  } catch (cause) {
    error(`Could not ask the FSF running at ${server.base}: ${cause?.message ?? cause}`);
    return 1;
  }
  if (!checked.ok || !checked.body) {
    error(checked.body?.error ?? `The FSF running at ${server.base} answered ${checked.status}.`);
    return 1;
  }
  const status = checked.body;
  if (check) {
    for (const line of describeStatus(status)) log(line);
    return status.checkError ? 1 : 0;
  }
  if (!status.updateAvailable) {
    for (const line of describeStatus(status)) log(line);
    return 0;
  }
  let started;
  try {
    started = await call(fetchImpl, `${server.base}/api/update/start`, {
      method: "POST",
      token: server.token,
      timeout: START_TIMEOUT_MS,
    });
  } catch (cause) {
    error(`Could not ask the FSF running at ${server.base}: ${cause?.message ?? cause}`);
    return 1;
  }
  if (!started.ok) {
    error(started.body?.error ?? `The FSF running at ${server.base} answered ${started.status}.`);
    return 1;
  }
  const target = started.body?.target ?? status.latest;
  log(`FSF ${target} is installing. FSF restarts once no agent is working.`);
  return 0;
}

/** Nothing is running: this process does the same install FSF Desktop would have asked for. */
async function updateThisInstall({ check, dataDir, env, fetchImpl, log, error }) {
  const selfUpdate = createSelfUpdate({
    dataDir,
    sessions: () => [],
    version: packageVersion(),
    env,
    fetchImpl,
  });
  if (check) {
    const status = await selfUpdate.refresh({ force: true });
    for (const line of describeStatus(status)) log(line);
    return status.checkError ? 1 : 0;
  }
  const started = await selfUpdate.start();
  if (!started.ok) {
    const status = started.status ?? (await selfUpdate.status());
    if (status.updateAvailable === false) {
      for (const line of describeStatus(status)) log(line);
      return 0;
    }
    if (status.checkError) error(status.checkError);
    error(started.error ?? "FSF could not update.");
    return 1;
  }
  await selfUpdate.settled();
  const status = await selfUpdate.status();
  for (const line of describeStatus(status, { hint: false })) log(line);
  return status.state === "failed" ? 1 : 0;
}

/**
 * `fsf update [--check]`.
 * @param {{
 *   port?: string,
 *   check?: boolean,
 *   dataDir?: string,
 *   env?: NodeJS.ProcessEnv,
 *   fetchImpl?: typeof fetch,
 *   log?: (line: string) => void,
 *   error?: (line: string) => void,
 * }} [options]
 * @returns {Promise<number>} the exit code
 */
export async function runUpdateCommand({
  port,
  check = false,
  dataDir = path.join(os.homedir(), ".ade"),
  env = process.env,
  fetchImpl = fetch,
  log = console.log,
  error = console.error,
} = {}) {
  const running = await findRunningServer({
    ports: candidatePorts({ port, env }),
    dataDir,
    fetchImpl,
  });
  if (running) return updateRunningServer(running, { check, fetchImpl, log, error });
  return updateThisInstall({ check, dataDir, env, fetchImpl, log, error });
}
