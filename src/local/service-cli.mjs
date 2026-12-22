// `fsf service install | uninstall | status`: runs FSF as a user-level systemd service (Linux), so it
// keeps running after the terminal closes. User level only: no root, no sudo, nothing under /etc.
// The unit's ExecStart is built from this Node and this bin/fsf.mjs, never from user text, and every
// systemctl call is an argv array through src/local/spawn.mjs (no shell).
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PORT } from "../shared/runtime-contract.mjs";
import { runCommand } from "./spawn.mjs";

export const UNIT_NAME = "fsf.service";
const ENTRY = fileURLToPath(new URL("../../bin/fsf.mjs", import.meta.url));
const DEFAULT_PATH = "/usr/local/bin:/usr/bin:/bin";
// Words systemd reads as they are; anything else is double-quoted and escaped.
const SAFE_WORD = /^[A-Za-z0-9_/.,:=+@-]+$/;
const PROBE_TIMEOUT_MS = 2000;
const COMMAND_TIMEOUT_MS = 30_000;
const ACTIONS = ["install", "uninstall", "status"];

/** The user-level unit path: ~/.config/systemd/user/fsf.service under `home`. */
export function unitPath(home = os.homedir()) {
  return path.join(home, ".config", "systemd", "user", UNIT_NAME);
}

function hasControl(text) {
  return [...text].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);
}

/**
 * One systemd word. Plain when safe; otherwise double-quoted, with `"` and `\` escaped and
 * `%` and `$` doubled so systemd does not expand them as specifiers or variables.
 * @param {string} value
 */
export function systemdWord(value) {
  if (hasControl(value)) throw new Error("A unit value contains a control character.");
  if (SAFE_WORD.test(value)) return value;
  const escaped = value
    .replace(/[\\"]/g, (ch) => `\\${ch}`)
    .replace(/%/g, () => "%%")
    .replace(/\$/g, () => "$$");
  return `"${escaped}"`;
}

/**
 * The unit text. The only values are the absolute Node and FSF paths, the port, the home folder
 * (the WorkingDirectory and HOME), and the PATH the installing shell had.
 * @param {{ node: string, entry: string, port: number, home: string, pathEnv: string }} input
 */
export function renderUnit({ node, entry, port, home, pathEnv }) {
  for (const [label, value] of [
    ["Node", node],
    ["FSF", entry],
    ["home", home],
  ])
    if (!path.isAbsolute(value)) throw new Error(`The ${label} path must be absolute: ${value}`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid port: ${port}`);
  const execStart = [node, entry, "--port", String(port)].map(systemdWord).join(" ");
  return [
    "[Unit]",
    "Description=FSF (First Steps Forward)",
    "",
    "[Service]",
    "Type=simple",
    `ExecStart=${execStart}`,
    `WorkingDirectory=${systemdWord(home)}`,
    `Environment=${systemdWord(`HOME=${home}`)}`,
    `Environment=${systemdWord(`PATH=${pathEnv}`)}`,
    // on-failure, not always: POST /api/shutdown exits 0, and a deliberate Stop must stay stopped.
    "Restart=on-failure",
    "RestartSec=3",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

/** Splits a systemd word list, undoing the quoting renderUnit writes. */
function splitWords(text) {
  const words = [];
  let current = null;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === "\\" && i + 1 < text.length) current += text[++i];
      else if (ch === '"') quoted = false;
      else current += ch;
    } else if (ch === '"') {
      quoted = true;
      current ??= "";
    } else if (ch === " ") {
      if (current !== null) words.push(current);
      current = null;
    } else current = (current ?? "") + ch;
  }
  if (current !== null) words.push(current);
  return words.map((word) => word.replace(/%%/g, "%").replace(/\$\$/g, "$"));
}

/**
 * What an installed unit runs: its Node, its FSF entry and its port, or null when the text has no
 * ExecStart line.
 * @param {string} text
 */
export function parseUnit(text) {
  const line = text.split("\n").find((l) => l.startsWith("ExecStart="));
  if (!line) return null;
  const words = splitWords(line.slice("ExecStart=".length));
  const at = words.indexOf("--port");
  return {
    node: words[0] ?? "",
    entry: words[1] ?? "",
    port: at >= 0 ? Number(words[at + 1]) : null,
  };
}

function parsePort(raw) {
  const port = Number(raw);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

const exists = (file) =>
  fs.stat(file).then(
    (st) => st.isFile(),
    () => false,
  );

function nodeNote(node, entry) {
  return [
    `Note: this unit runs this Node and this FSF: ${node} ${entry}`,
    "If you switch Node (nvm, fnm, volta) or change where npm installs FSF, the unit keeps the old",
    "paths. Run `fsf service install` again from the Node you use now. `fsf service status` checks it.",
  ];
}

/** Whether FSF answers `/api/hello` on this port of loopback. Never prints the body's contents. */
async function answersAsFsf(port, fetchImpl) {
  try {
    const res = await fetchImpl(`http://127.0.0.1:${port}/api/hello`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.fsf === true) return `answers as FSF, version ${body.version ?? "unknown"}`;
    return "answers, but not as FSF";
  } catch {
    return "nothing answers as FSF";
  }
}

/**
 * Runs one `fsf service` action. Returns the exit code: 0 on success, 1 on any failure, with the
 * real cause printed. Nothing is written when systemd's user manager is unavailable.
 * @param {"install" | "uninstall" | "status"} action
 * @param {{
 *   port?: string, env?: NodeJS.ProcessEnv, home?: string, execPath?: string, entry?: string,
 *   run?: typeof runCommand, fetchImpl?: typeof fetch,
 *   log?: (line: string) => void, error?: (line: string) => void,
 * }} [options]
 */
export async function runServiceCommand(
  action,
  {
    port: rawPort,
    env = process.env,
    home = os.homedir(),
    execPath = process.execPath,
    entry = ENTRY,
    run = runCommand,
    fetchImpl = fetch,
    log = console.log,
    error = console.error,
  } = {},
) {
  if (!ACTIONS.includes(action)) {
    error("Use `fsf service install`, `fsf service uninstall` or `fsf service status`.");
    return 1;
  }
  const file = unitPath(home);
  const systemctl = (args) =>
    run("systemctl", ["--user", ...args], { env, timeout: COMMAND_TIMEOUT_MS });
  const step = async (args) => {
    const res = await systemctl(args);
    if (res.code === 0) return true;
    error(
      `systemctl --user ${args.join(" ")} failed (exit ${res.code}): ${res.stderr.trim() || res.stdout.trim() || "no output"}`,
    );
    return false;
  };
  const activeState = async () => {
    const res = await systemctl(["is-active", UNIT_NAME]);
    return res.stdout.trim() || res.stderr.trim() || `unknown (exit ${res.code})`;
  };

  const probe = await systemctl(["show-environment"]);
  if (probe.code !== 0) {
    const why =
      probe.code === 127
        ? "systemctl is not on PATH"
        : probe.stderr.trim() || `systemctl exited ${probe.code}`;
    error(
      `fsf service needs systemd's user manager (systemctl --user), which is not here: ${why}.`,
    );
    error("Nothing was changed. This command only works where systemd's user manager runs.");
    return 1;
  }

  const explicit = rawPort ?? env.PORT;
  try {
    if (action === "install") {
      const port = explicit === undefined ? DEFAULT_PORT : parsePort(explicit);
      if (port === null) {
        error(`Invalid port: ${explicit}`);
        return 1;
      }
      if (!(await exists(entry))) {
        error(`FSF's entry point is missing: ${entry}`);
        return 1;
      }
      const text = renderUnit({
        node: execPath,
        entry,
        port,
        home,
        pathEnv: env.PATH || DEFAULT_PATH,
      });
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp-${process.pid}`;
      await fs.writeFile(tmp, text, { mode: 0o644 });
      await fs.rename(tmp, file);
      log(`Wrote ${file}`);
      // A unit that is already running keeps its old ExecStart until it restarts.
      const wasActive = (await activeState()) === "active";
      const steps = [["daemon-reload"], ["enable", "--now", UNIT_NAME]];
      if (wasActive) steps.push(["restart", UNIT_NAME]);
      for (const args of steps) {
        if (await step(args)) continue;
        error(
          `The unit file is at ${file}. Fix the cause above and run \`fsf service install\` again, or \`fsf service uninstall\`.`,
        );
        return 1;
      }
      log(`Enabled and started ${UNIT_NAME}. FSF should answer on http://127.0.0.1:${port}/.`);
      log("Check it with `fsf service status`.");
      if (/[\\/]_npx[\\/]/.test(entry))
        log(
          "This FSF runs from npx's cache, which npx may clear. Install it with `npm install -g @dezignerdrugz/first-steps-forward` and install the service from there.",
        );
      for (const line of nodeNote(execPath, entry)) log(line);
      log(
        "FSF stops when you log out unless lingering is on. To keep it running after logout, run this yourself (it needs root or polkit, so this command does not run it):",
      );
      log(`  loginctl enable-linger ${userName(env)}`);
      return 0;
    }

    if (action === "uninstall") {
      const installed = await exists(file);
      // Stop and disable what the unit file defines. A unit that was never installed has nothing
      // to stop, so its failures are expected and ignored; a real unit's failures stop the removal.
      for (const args of [
        ["stop", UNIT_NAME],
        ["disable", UNIT_NAME],
      ]) {
        const res = await systemctl(args);
        if (res.code !== 0 && installed) {
          error(
            `systemctl --user ${args.join(" ")} failed (exit ${res.code}): ${res.stderr.trim() || res.stdout.trim() || "no output"}`,
          );
          error(`The unit file was left in place at ${file}. Fix the cause and run this again.`);
          return 1;
        }
      }
      if (installed) {
        await fs.rm(file);
        log(`Removed ${file}`);
      } else log(`No unit file at ${file}; nothing to remove.`);
      if (!(await step(["daemon-reload"]))) return 1;
      log("Stopped and disabled FSF. Linger (loginctl) and your FSF data were not changed.");
      return 0;
    }

    // status
    const text = await fs.readFile(file, "utf8").catch(() => null);
    const unit = text === null ? null : parseUnit(text);
    const port = explicit !== undefined ? parsePort(explicit) : (unit?.port ?? DEFAULT_PORT);
    if (port === null) {
      error(`Invalid port: ${explicit}`);
      return 1;
    }
    log(`Unit file: ${file} (${text === null ? "not installed" : "installed"})`);
    log(`systemd: ${await activeState()}`);
    if (unit) {
      log(`ExecStart: ${unit.node} ${unit.entry} --port ${unit.port}`);
      if (!(await exists(unit.entry)))
        log("Warning: the unit's FSF is no longer on disk. Run `fsf service install` again.");
    }
    log(`Port ${port}: ${await answersAsFsf(port, fetchImpl)}`);
    for (const line of nodeNote(unit?.node || execPath, unit?.entry || entry)) log(line);
    return 0;
  } catch (cause) {
    error(cause?.message ?? String(cause));
    return 1;
  }
}

function userName(env) {
  try {
    return os.userInfo().username;
  } catch {
    return env.USER || "<your-user>";
  }
}
