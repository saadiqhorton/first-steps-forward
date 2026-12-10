// @ts-check
// Keep ADE's process PATH honest after an install and when a desktop session
// (Hyprland/uwsm, Electron) did not inherit a login shell. Directories are
// prepended as argv-safe absolute paths; nothing is interpolated into a shell.
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { npmGlobalBinFromRoot, prependPath } from "./harness.mjs";

/**
 * User-writable bin dirs ADE should see without a restart. Order is prepend
 * order (first wins on PATH).
 * @param {{
 *   platform?: string,
 *   homedir?: string,
 *   env?: NodeJS.ProcessEnv,
 *   exists?: (dir: string) => boolean,
 * }} [opts]
 * @returns {string[]}
 */
export function userBinDirs({
  platform = process.platform,
  homedir,
  env = process.env,
  exists = existsSync,
} = {}) {
  const home = homedir || env.HOME || env.USERPROFILE || "";
  if (!home) return [];
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  /** @type {string[]} */
  const dirs = [];
  if (platform === "win32") {
    const appdata = env.APPDATA || join(home, "AppData", "Roaming");
    dirs.push(join(appdata, "npm"));
    dirs.push(join(home, "AppData", "Local", "mise", "shims"));
    dirs.push(join(home, ".local", "bin"));
  } else {
    dirs.push(join(home, ".local", "bin"));
    dirs.push(join(home, ".bun", "bin"));
    dirs.push(join(home, ".npm-global", "bin"));
    dirs.push(join(home, ".local", "share", "mise", "shims"));
    dirs.push(join(home, ".linuxbrew", "bin"));
    dirs.push("/home/linuxbrew/.linuxbrew/bin");
    dirs.push("/opt/homebrew/bin");
    dirs.push("/usr/local/bin");
  }
  return [...new Set(dirs.filter((dir) => typeof dir === "string" && dir && exists(dir)))];
}

/**
 * Read PATH from a login shell. The command string is a constant; `shell` must
 * be an absolute executable from $SHELL, never a user-typed line.
 * @param {{
 *   platform?: string,
 *   env?: NodeJS.ProcessEnv,
 *   run: (bin: string, args: string[], opts?: object) => Promise<{ code: number, stdout?: string }>,
 *   timeout?: number,
 * }} opts
 * @returns {Promise<string | null>}
 */
export async function loginShellPath({
  platform = process.platform,
  env = process.env,
  run,
  timeout = 4000,
}) {
  if (platform === "win32") return null;
  const shell = env.SHELL;
  if (typeof shell !== "string" || !shell.startsWith("/") || shell.includes("\0")) return null;
  const base = shell.split("/").pop() ?? "";
  if (!base || base.startsWith("-")) return null;
  try {
    const res = await run(shell, ["-lc", 'printf %s "$PATH"'], { timeout });
    if (res?.code !== 0) return null;
    const line = String(res.stdout ?? "").trim();
    return line || null;
  } catch {
    return null;
  }
}

/**
 * Prepend dirs from a login-shell PATH that are not already present.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} loginPath
 * @param {{ platform?: string }} [opts]
 */
export function mergeLoginPath(env, loginPath, { platform = process.platform } = {}) {
  const delimiter = platform === "win32" ? ";" : ":";
  const extra = String(loginPath)
    .split(delimiter)
    .map((dir) => dir.trim())
    .filter((dir) => dir.startsWith("/") || (platform === "win32" && /^[A-Za-z]:[\\/]/.test(dir)));
  for (const dir of extra.reverse()) prependPath(dir, env, { platform });
}

/** @param {string} home */
function homeIsOperatorHome(home) {
  if (!home) return false;
  try {
    return path.resolve(home) === path.resolve(os.userInfo().homedir);
  } catch {
    return true;
  }
}

/**
 * Refresh PATH so a just-installed CLI is found without restarting ADE.
 * @param {{
 *   platform?: string,
 *   homedir?: string,
 *   env?: NodeJS.ProcessEnv,
 *   npmRoot?: string | null,
 *   run?: (bin: string, args: string[], opts?: object) => Promise<{ code: number, stdout?: string }>,
 *   exists?: (dir: string) => boolean,
 *   login?: boolean,
 * }} [opts]
 */
export async function applyHarnessPath({
  platform = process.platform,
  homedir,
  env = process.env,
  npmRoot = null,
  run,
  exists = existsSync,
  login = false,
} = {}) {
  const home = homedir || env.HOME || env.USERPROFILE || os.homedir();
  // Login-shell PATH reads the operator bashrc. Skip it when HOME is a
  // sandbox or test dir so nvm/global bins cannot leak into isolated probes.
  if (login && run && platform !== "win32" && homeIsOperatorHome(home)) {
    const fromShell = await loginShellPath({ platform, env, run });
    if (fromShell) mergeLoginPath(env, fromShell, { platform });
  }
  // A sandbox HOME gets only its own bin dirs. The fixed system dirs (/usr/local/bin,
  // Homebrew) would put the operator's real npm and CLIs ahead of whatever the sandbox's
  // PATH names, the same leak the login-shell skip above closes.
  const sandboxed = !homeIsOperatorHome(home);
  const sep = platform === "win32" ? path.win32.sep : path.posix.sep;
  const underHome = (dir) => dir.startsWith(home.endsWith(sep) ? home : home + sep);
  for (const dir of userBinDirs({ platform, homedir: home, env, exists })) {
    if (sandboxed && !underHome(dir)) continue;
    prependPath(dir, env, { platform });
  }
  const npmBin = npmGlobalBinFromRoot(npmRoot, { platform });
  if (npmBin) prependPath(npmBin, env, { platform });
  const userNpm = path.join(home, ".npm-global", "bin");
  if (exists(userNpm) || platform !== "win32")
    prependPath(path.resolve(userNpm), env, { platform });
  return env;
}

export function npmUserPrefix(homedir, { platform = process.platform } = {}) {
  const home = homedir || process.env.HOME || process.env.USERPROFILE || "";
  if (!home) return null;
  const join = platform === "win32" ? path.win32.join : path.join;
  return join(home, ".npm-global");
}

/** Arch's distro npm prefix (`/usr` from `/usr/lib/node_modules`). Intel Homebrew `/usr/local` is not this. */
export function isSystemNpmPrefix(prefix) {
  if (typeof prefix !== "string" || !prefix) return false;
  const n = prefix.replace(/\\/g, "/");
  return n === "/usr" || n.startsWith("/usr/lib/") || n === "/usr/lib";
}
