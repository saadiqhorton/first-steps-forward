// @ts-check
// Detect how an agent CLI (built-in or custom ACP) was installed, and map that
// source onto an argv-only install/update command ADE can spawn. Never build a
// command by interpolating a string into a shell.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Methods ADE can install or update in-app. `other` is only the unknowable leftover. */
export const UPDATABLE_METHODS = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "volta",
  "brew",
  "mise",
  "native",
  "script",
  "cargo",
  "pipx",
  "uv",
  "winget",
  "scoop",
  "pacman",
  "aur",
]);

export const PERMISSION_HINT =
  "This install could not write to the destination (permission denied). ADE does not run sudo. Fix the directory's permissions, or install this CLI somewhere you can write, then try again.";

const BUN_TRUST = new Set(["@opencode/cli"]);

/**
 * npm global install/update argv. Packages that ship a native binary via
 * postinstall or optionalDependencies must run scripts (`scripts: true`).
 * Pi's documented install is `--ignore-scripts`.
 * @param {string} pkg
 * @param {{ latest?: boolean, scripts?: boolean, prefix?: string }} [options]
 * @returns {[string, string[]] | null}
 */
export function npmHarnessCommand(pkg, { latest = false, scripts = true, prefix } = {}) {
  if (typeof pkg !== "string" || !pkg) return null;
  const name = latest ? `${pkg}@latest` : pkg;
  /** @type {string[]} */
  const args = ["install", "-g"];
  if (prefix) {
    if (!isSafePrefix(prefix)) return null;
    args.push("--prefix", prefix);
  }
  args.push(scripts ? "--ignore-scripts=false" : "--ignore-scripts", name);
  return ["npm", args];
}

/** npm packages ADE may treat as this agent's global install (primary first). */
export function harnessNpmPackages(agent) {
  const primary = agent?.harness?.pkg;
  const extra = Array.isArray(agent?.harness?.pkgs) ? agent.harness.pkgs : [];
  const custom = agent?.customAcp?.npmPkg || agent?.npmPkg;
  return [...new Set([primary, ...extra, custom].filter((pkg) => typeof pkg === "string" && pkg))];
}

/** @param {unknown} value */
export function isValidArgv(value) {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 100 &&
    value.every(
      (item) =>
        typeof item === "string" && item.length > 0 && item.length <= 2000 && !item.includes("\0"),
    )
  );
}

/** @param {string[]} argv @returns {[string, string[]]} */
export function argvToCommand(argv) {
  return [argv[0], argv.slice(1)];
}

/**
 * Vendor self-update for CLIs that document one. Prefer this over re-running
 * a package manager when the binary is already on PATH.
 * @param {{ id?: string, bin?: string, harness?: { selfUpdates?: boolean } }} agent
 * @returns {[string, string[]] | null}
 */
export function selfUpdateCommand(agent) {
  const id = agent?.id;
  const bin = agent?.bin;
  if (id === "claude" || bin === "claude") return ["claude", ["update"]];
  if (id === "opencode" || bin === "opencode") return ["opencode", ["upgrade"]];
  if (id === "pi" || bin === "pi") return ["pi", ["update"]];
  if (id === "grok" || bin === "grok") return ["grok", ["update"]];
  if (
    agent?.harness?.selfUpdates &&
    typeof bin === "string" &&
    bin &&
    !bin.includes("/") &&
    !bin.includes("\\")
  )
    return [bin, ["update"]];
  return null;
}

export function canUpdateInApp(install, agent) {
  if (isValidArgv(install?.updateArgv)) return true;
  if (UPDATABLE_METHODS.has(install?.method)) return true;
  return !!(agent && updateCommandFor(install, agent));
}

/** Rebuild the detector result from a persisted agent row. */
export function installFromRow(row) {
  if (!row) return { method: "missing" };
  return {
    method: row.installMethod || (row.installed ? "other" : "missing"),
    ...(row.installPath ? { path: row.installPath } : {}),
    ...(row.npmPkg ? { pkg: row.npmPkg } : {}),
    ...(row.npmPrefix ? { npmPrefix: row.npmPrefix } : {}),
    ...(row.brewItem ? { brewItem: row.brewItem } : {}),
    ...(row.miseTool ? { miseTool: row.miseTool } : {}),
    ...(row.crate ? { crate: row.crate } : {}),
    ...(row.toolName ? { toolName: row.toolName } : {}),
    ...(isValidArgv(row.updateArgv) ? { updateArgv: row.updateArgv } : {}),
    ...(isValidArgv(row.installArgv) ? { installArgv: row.installArgv } : {}),
    ...(isValidArgv(row.versionArgv) ? { versionArgv: row.versionArgv } : {}),
    ...(row.pacmanPkg ? { pacmanPkg: row.pacmanPkg } : {}),
    ...(row.aurHelper ? { aurHelper: row.aurHelper } : {}),
  };
}

/**
 * @param {{ method?: string, path?: string }} install
 * @param {{ name?: string }} [agent]
 */
export function manualUpdateMessage(install, agent) {
  const where = install?.path || "an unknown path";
  const name = agent?.name || "this harness";
  return `${name} is installed at ${where}. ADE cannot tell how this custom harness was installed, and no update command is set. Add an update command (argv) when you edit it — first item is the executable, one item per argument.`;
}

/** @param {string | string[]} text */
export function permissionHintFromOutput(text) {
  const blob = Array.isArray(text) ? text.join("\n") : String(text ?? "");
  if (/EACCES|EPERM|permission denied|operation not permitted/i.test(blob)) return PERMISSION_HINT;
  return null;
}

/**
 * @param {object} install
 * @param {object} agent
 * @returns {[string, string[]] | null}
 */
export function installCommandFor(install, agent) {
  if (isValidArgv(install?.installArgv)) return argvToCommand(install.installArgv);
  if (isValidArgv(agent?.customAcp?.installArgv)) return argvToCommand(agent.customAcp.installArgv);
  if (isValidArgv(agent?.harnessOverrides?.installArgv))
    return argvToCommand(agent.harnessOverrides.installArgv);
  return officialArgv(agent, "install", agent?.platform ?? install?.platform);
}

/**
 * Map a detected source onto the argv ADE should spawn. Prefer the CLI's own
 * self-update when one exists (except Homebrew/mise, which own the files).
 * @param {object} install
 * @param {object} agent
 * @returns {[string, string[]] | null}
 */
export function updateCommandFor(install, agent) {
  if (isValidArgv(install?.updateArgv)) return argvToCommand(install.updateArgv);
  if (isValidArgv(agent?.customAcp?.updateArgv)) return argvToCommand(agent.customAcp.updateArgv);
  if (isValidArgv(agent?.harnessOverrides?.updateArgv))
    return argvToCommand(agent.harnessOverrides.updateArgv);
  const method = install?.method;
  if (method === "missing") return null;
  if (method === "brew" || method === "mise") return null;
  if (method === "pacman" || method === "aur")
    return officialArgv(agent, "update", agent?.platform ?? install?.platform);
  const self = selfUpdateCommand(agent);
  if (self) return self;
  const pkg = install?.pkg || harnessNpmPackages(agent)[0];
  const name = install?.toolName || install?.crate || pkg || agent?.bin;
  if (method === "npm") {
    const prefix = npmPrefixForCommand(install, agent);
    return npmHarnessCommand(pkg, {
      latest: true,
      scripts: agent?.harness?.npmScripts !== false,
      ...(prefix ? { prefix } : {}),
    });
  }
  if (method === "pnpm" && pkg) return ["pnpm", ["add", "-g", `${pkg}@latest`]];
  if (method === "yarn" && pkg) return ["yarn", ["global", "add", `${pkg}@latest`]];
  if (method === "bun" && pkg) {
    const args = ["install", "-g"];
    if (BUN_TRUST.has(pkg)) args.push("--trust");
    args.push(`${pkg}@latest`);
    return ["bun", args];
  }
  if (method === "volta" && pkg) return ["volta", ["install", `${pkg}@latest`]];
  if (method === "cargo" && name) return ["cargo", ["install", "--force", String(name)]];
  if (method === "pipx" && name) return ["pipx", ["upgrade", String(name)]];
  if (method === "uv" && name) return ["uv", ["tool", "upgrade", String(name)]];
  if (method === "winget" && name)
    return ["winget", ["upgrade", "--disable-interactivity", "--name", String(name)]];
  if (method === "scoop" && name) return ["scoop", ["update", String(name)]];
  return officialArgv(agent, "update", agent?.platform ?? install?.platform);
}

/**
 * Short label for the updater ADE will spawn, shown under the Update chip.
 * @param {object} install
 * @param {object} agent
 * @returns {string | null}
 */
export function updateSourceLabel(install, agent) {
  if (
    isValidArgv(install?.updateArgv) ||
    isValidArgv(agent?.customAcp?.updateArgv) ||
    isValidArgv(agent?.harnessOverrides?.updateArgv)
  )
    return "via override";
  const method = install?.method;
  if (method === "brew") return "via Homebrew";
  if (method === "mise") return "via mise";
  if (method === "pacman" || method === "aur") return "via npm (user install)";
  const command = updateCommandFor(install, agent);
  if (!command) return null;
  const self = selfUpdateCommand(agent);
  if (sameCommand(command, self)) return "self-update";
  const byMethod = {
    npm: "via npm",
    pnpm: "via pnpm",
    yarn: "via yarn",
    bun: "via bun",
    volta: "via Volta",
    cargo: "via cargo",
    pipx: "via pipx",
    uv: "via uv",
    winget: "via winget",
    scoop: "via scoop",
  };
  if (byMethod[method]) return byMethod[method];
  const bin = String(command[0] ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    ?.replace(/\.exe$/i, "")
    .toLowerCase();
  if (bin === "npm") return "via npm";
  if (bin === "pnpm") return "via pnpm";
  if (bin === "yarn") return "via yarn";
  if (bin === "bun") return "via bun";
  if (bin === "brew") return "via Homebrew";
  if (bin === "mise") return "via mise";
  return "self-update";
}

/**
 * Detect the manager of the exact binary ADE will launch. Homebrew and mise
 * are applied by the caller after this returns `other`.
 * @param {object} agent
 * @param {object} deps
 */
export async function detectInstallSource(agent, deps = {}) {
  const bin = agent?.bin;
  if (!bin) return { method: "missing" };
  const platform = deps.platform ?? process.platform;
  const whichPath = await resolveWhich(bin, deps);
  const overrides = argvOverrides(agent);
  if (!whichPath) {
    return { method: "missing", ...overrides };
  }
  const pathImpl = pathImplFor(platform, [deps.homedir, whichPath, bin].join("\0"));
  const homedir = homeDir(deps, pathImpl);

  let resolved = whichPath;
  try {
    resolved = await deps.realpath(whichPath);
  } catch {
    resolved = whichPath;
  }
  resolved = pathImpl.normalize(resolved);

  const pkgs = harnessNpmPackages(agent);
  const node = await detectNodeInstall({
    agent,
    whichPath,
    resolved,
    pkgs,
    deps,
    platform,
    pathImpl,
    homedir,
  });
  if (node) return { ...node, ...overrides };

  const native = detectNativeLayout(agent, whichPath, resolved, { homedir, platform, pathImpl });
  if (native) return { ...native, ...overrides };

  const tool = detectLanguageTool(whichPath, resolved, { homedir, platform, pathImpl, bin });
  if (tool) return { ...tool, ...overrides };

  const mise = detectMiseLayout(whichPath, resolved, { homedir, platform, pathImpl });
  if (mise) return { ...mise, ...overrides };

  const script = detectScriptLayout(agent, whichPath, resolved, { homedir, platform, pathImpl });
  if (script) return { ...script, ...overrides };

  // Leave method `other` so the caller can still run Homebrew / mise / pacman
  // ownership checks. Self-update is applied after those, or by updateCommandFor.
  return { method: "other", path: whichPath, ...overrides };
}

function argvOverrides(agent) {
  const config = { ...(agent?.harnessOverrides ?? {}), ...(agent?.customAcp ?? {}) };
  /** @type {Record<string, string[]>} */
  const extra = {};
  if (isValidArgv(config.installArgv)) extra.installArgv = config.installArgv;
  if (isValidArgv(config.updateArgv)) extra.updateArgv = config.updateArgv;
  if (isValidArgv(config.versionArgv)) extra.versionArgv = config.versionArgv;
  return extra;
}

/** @param {object} agent @param {"install" | "update"} kind @param {string} [platform] */
function officialArgv(agent, kind, platform = process.platform) {
  if (platform === "win32") {
    const native = windowsOfficialCommand(agent?.id || agent?.bin, kind);
    if (native) return native;
  }
  const pkg = harnessNpmPackages(agent)[0];
  const prefix = agent?.userNpmPrefix;
  if (pkg && prefix) {
    return npmHarnessCommand(pkg, {
      latest: kind === "update",
      scripts: agent?.harness?.npmScripts !== false,
      prefix,
    });
  }
  const command = kind === "update" ? agent?.harness?.update : agent?.harness?.install;
  if (Array.isArray(command) && typeof command[0] === "string" && Array.isArray(command[1])) {
    return /** @type {[string, string[]]} */ (command);
  }
  return null;
}

/**
 * Documented native Windows installers. Constant argv; the URL is not taken
 * from user input. npm is not the vendor's first-choice Windows path for these.
 * @param {string} id
 * @param {"install" | "update"} kind
 * @returns {[string, string[]] | null}
 */
export function windowsOfficialCommand(id, kind = "install") {
  const name = String(id ?? "").toLowerCase();
  if (name === "codex")
    return [
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "irm https://chatgpt.com/codex/install.ps1 | iex",
      ],
    ];
  if (name === "claude")
    return [
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "irm https://claude.ai/install.ps1 | iex",
      ],
    ];
  if (name === "pi")
    return [
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "irm https://pi.dev/install.ps1 | iex",
      ],
    ];
  if (name === "opencode") {
    if (kind === "update")
      return [
        "winget",
        ["upgrade", "--id", "Anomaly.OpenCode", "--exact", "--disable-interactivity"],
      ];
    return [
      "winget",
      [
        "install",
        "--id",
        "Anomaly.OpenCode",
        "--exact",
        "--accept-package-agreements",
        "--accept-source-agreements",
        "--disable-interactivity",
      ],
    ];
  }
  return null;
}

function npmPrefixForCommand(install, agent) {
  const detected = typeof install?.npmPrefix === "string" ? install.npmPrefix : "";
  const fallback = typeof agent?.userNpmPrefix === "string" ? agent.userNpmPrefix : "";
  const n = detected.replace(/\\/g, "/");
  const system = n === "/usr" || n === "/usr/lib" || n.startsWith("/usr/lib/");
  if (system) return fallback || undefined;
  // Probe already chose a user prefix (EACCES / not writable). Prefer it.
  if (fallback && detected && fallback !== detected) return fallback;
  return detected || fallback || undefined;
}

function sameCommand(left, right) {
  return !!(
    left &&
    right &&
    left[0] === right[0] &&
    Array.isArray(left[1]) &&
    Array.isArray(right[1]) &&
    left[1].join("\0") === right[1].join("\0")
  );
}

function pathImplFor(platform, sample = "") {
  if (platform === "win32" && (/\\/.test(sample) || /^[A-Za-z]:/.test(sample))) return path.win32;
  return path;
}

function homeDir(deps, pathImpl) {
  const raw =
    deps.homedir ||
    deps.env?.HOME ||
    deps.env?.USERPROFILE ||
    process.env.HOME ||
    process.env.USERPROFILE ||
    os.homedir();
  return typeof raw === "string" && raw ? pathImpl.resolve(raw) : "";
}

async function pathExists(bin, deps) {
  try {
    if (typeof deps.access === "function") {
      await deps.access(bin);
      return true;
    }
    await fs.access(bin);
    return true;
  } catch {
    return false;
  }
}

async function resolveWhich(bin, deps) {
  if (typeof bin !== "string" || !bin) return null;
  if (bin.includes("/") || bin.includes("\\")) {
    try {
      return await deps.realpath(bin);
    } catch {
      return (await pathExists(bin, deps)) ? bin : null;
    }
  }
  const found = await deps.which?.(bin);
  return found || null;
}

function isSafePrefix(prefix) {
  if (typeof prefix !== "string" || !prefix) return false;
  if (prefix.startsWith("-") || prefix.includes("\0")) return false;
  return path.isAbsolute(prefix) || path.win32.isAbsolute(prefix);
}

function slash(value) {
  return String(value ?? "").replace(/\\/g, "/");
}

function under(parent, child, pathImpl, platform) {
  if (!parent || !child) return false;
  const root = pathImpl.resolve(parent);
  const target = pathImpl.resolve(child);
  if (platform === "win32") {
    const a = slash(root).toLowerCase();
    const b = slash(target).toLowerCase();
    return b === a || b.startsWith(`${a}/`);
  }
  return target === root || target.startsWith(root + pathImpl.sep);
}

function packageFromNodeModules(resolved, pkgs, pathImpl) {
  const unified = slash(resolved);
  const names = pkgs.length ? pkgs : inferPackages(unified);
  for (const pkg of names) {
    const needle = `/node_modules/${pkg}`;
    const idx = unified.toLowerCase().indexOf(needle.toLowerCase());
    if (idx < 0) continue;
    const after = unified.slice(idx + needle.length);
    if (after && !after.startsWith("/")) continue;
    const pkgDir = unified.slice(0, idx + needle.length).replace(/\//g, pathImpl.sep);
    return { pkg, pkgDir };
  }
  return null;
}

function inferPackages(unified) {
  const match = unified.match(/\/node_modules\/(@[^/]+\/[^/]+|[^/]+)/);
  return match ? [match[1]] : [];
}

function npmPrefixFromPackageDir(pkgDir, pathImpl, platform) {
  if (!pkgDir) return null;
  let dir = pkgDir;
  const parentName = pathImpl.basename(pathImpl.dirname(dir));
  if (parentName.startsWith("@")) dir = pathImpl.dirname(dir);
  const nm = pathImpl.dirname(dir);
  if (pathImpl.basename(nm) !== "node_modules") return null;
  return prefixFromNpmRoot(nm, pathImpl, platform);
}

function prefixFromNpmRoot(npmRoot, pathImpl, platform) {
  if (!npmRoot) return null;
  const root = pathImpl.resolve(npmRoot);
  if (pathImpl.basename(root) !== "node_modules") return null;
  const parent = pathImpl.dirname(root);
  if (platform === "win32") return parent;
  if (pathImpl.basename(parent) === "lib") return pathImpl.dirname(parent);
  return parent;
}

function classifyNodeManager(resolved, whichPath, pkgDir, { homedir, platform, pathImpl }) {
  const probe = [resolved, whichPath, pkgDir].filter(Boolean);
  const hit = (parts) =>
    probe.some((value) => under(pathImpl.join(homedir, ...parts), value, pathImpl, platform));
  if (
    probe.some((value) => /\/\.bun\//.test(slash(value))) ||
    hit([".bun"]) ||
    hit([".bun", "install", "global"])
  )
    return "bun";
  if (probe.some((value) => /\/\.volta\//.test(slash(value))) || hit([".volta"])) return "volta";
  if (
    probe.some((value) => /\/pnpm\//.test(slash(value)) || /\/\.pnpm\//.test(slash(value))) ||
    hit(["Library", "pnpm"]) ||
    hit([".local", "share", "pnpm"]) ||
    hit(["AppData", "Local", "pnpm"])
  )
    return "pnpm";
  if (
    probe.some(
      (value) => /\/\.config\/yarn\/global\//.test(slash(value)) || /\/\.yarn\//.test(slash(value)),
    ) ||
    hit([".config", "yarn", "global"]) ||
    hit([".yarn"])
  )
    return "yarn";
  return "npm";
}

async function detectNodeInstall({
  agent,
  whichPath,
  resolved,
  pkgs,
  deps,
  platform,
  pathImpl,
  homedir,
}) {
  const fromPath = packageFromNodeModules(resolved, pkgs, pathImpl);
  if (fromPath) {
    const method = classifyNodeManager(resolved, whichPath, fromPath.pkgDir, {
      homedir,
      platform,
      pathImpl,
    });
    const prefix =
      method === "npm" ? npmPrefixFromPackageDir(fromPath.pkgDir, pathImpl, platform) : null;
    const currentRoot = typeof deps.npmRoot === "function" ? await deps.npmRoot() : null;
    const currentPrefix = prefixFromNpmRoot(currentRoot, pathImpl, platform);
    // When ADE's npm is a different Node than the CLI, pass --prefix so the
    // update lands in the tree that actually owns this binary.
    const npmPrefix =
      method === "npm" && prefix && currentPrefix && slash(prefix) !== slash(currentPrefix)
        ? prefix
        : undefined;
    return {
      method,
      path: whichPath,
      pkg: fromPath.pkg,
      ...(npmPrefix ? { npmPrefix } : {}),
    };
  }

  if (platform === "win32" && deps.readFile) {
    const shim = await detectWindowsNpmShim(agent, whichPath, pkgs, deps, pathImpl);
    if (shim) return shim;
  }

  if (under(pathImpl.join(homedir, ".volta", "bin"), whichPath, pathImpl, platform)) {
    const pkg = pkgs[0];
    return { method: "volta", path: whichPath, ...(pkg ? { pkg } : {}) };
  }
  if (under(pathImpl.join(homedir, ".bun", "bin"), whichPath, pathImpl, platform)) {
    const pkg = pkgs[0];
    return { method: "bun", path: whichPath, ...(pkg ? { pkg } : {}) };
  }
  return null;
}

async function detectWindowsNpmShim(agent, whichPath, pkgs, deps, pathImpl) {
  const base = pathImpl.basename(whichPath).toLowerCase();
  const bin = String(agent?.bin ?? "").toLowerCase();
  if (!bin || (base !== `${bin}.cmd` && base !== `${bin}.ps1` && base !== bin)) return null;
  let shim = "";
  try {
    shim = String(await deps.readFile(whichPath));
  } catch {
    return null;
  }
  const names = pkgs.length ? pkgs : inferPackages(slash(shim).replace(/%~dp0/gi, "/"));
  for (const pkg of names) {
    const escape = (part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pkgPattern = pkg.split("/").map(escape).join("[\\\\/]");
    if (new RegExp(`node_modules[\\\\/]${pkgPattern}[\\\\/]`, "i").test(shim)) {
      const prefix = pathImpl.dirname(whichPath);
      return { method: "npm", path: whichPath, pkg, npmPrefix: prefix };
    }
  }
  return null;
}

function detectNativeLayout(agent, whichPath, resolved, { homedir, platform, pathImpl }) {
  const id = agent?.id;
  const bin = agent?.bin;
  const claude =
    id === "claude" || bin === "claude"
      ? [
          [".local", "share", "claude"],
          [".local", "bin"],
          [".claude", "local"],
          ["AppData", "Local", "claude"],
        ]
      : [];
  const opencode =
    id === "opencode" || bin === "opencode" ? [[".opencode", "bin"], [".opencode"]] : [];
  const pi = id === "pi" || bin === "pi" ? [[".pi", "agent"], [".pi", "bin"], [".pi"]] : [];
  for (const parts of [...claude, ...opencode, ...pi]) {
    if (under(pathImpl.join(homedir, ...parts), resolved, pathImpl, platform))
      return { method: "native", path: whichPath };
    if (under(pathImpl.join(homedir, ...parts), whichPath, pathImpl, platform))
      return { method: "native", path: whichPath };
  }
  return null;
}

function detectLanguageTool(whichPath, resolved, { homedir, platform, pathImpl, bin }) {
  const toolName = stripExe(pathImpl.basename(whichPath || bin || ""), platform);
  if (under(pathImpl.join(homedir, ".cargo", "bin"), resolved, pathImpl, platform))
    return { method: "cargo", path: whichPath, crate: toolName };
  const pipxRoots = [
    [".local", "pipx", "venvs"],
    [".local", "share", "pipx", "venvs"],
    ["pipx", "venvs"],
  ];
  for (const parts of pipxRoots) {
    const root = pathImpl.join(homedir, ...parts);
    if (under(root, resolved, pathImpl, platform)) {
      const name = segmentAfter(resolved, root, pathImpl) || toolName;
      return { method: "pipx", path: whichPath, toolName: name };
    }
  }
  const uvRoot = pathImpl.join(homedir, ".local", "share", "uv", "tools");
  if (under(uvRoot, resolved, pathImpl, platform)) {
    const name = segmentAfter(resolved, uvRoot, pathImpl) || toolName;
    return { method: "uv", path: whichPath, toolName: name };
  }
  if (platform === "win32") {
    if (/\/WindowsApps\//i.test(slash(resolved)) || /\/WindowsApps\//i.test(slash(whichPath)))
      return { method: "winget", path: whichPath, toolName };
    const scoop = pathImpl.join(homedir, "scoop", "apps");
    if (under(scoop, resolved, pathImpl, platform) || under(scoop, whichPath, pathImpl, platform)) {
      const name = segmentAfter(resolved, scoop, pathImpl) || toolName;
      return { method: "scoop", path: whichPath, toolName: name };
    }
  }
  return null;
}

function detectMiseLayout(whichPath, resolved, { homedir, platform, pathImpl }) {
  const shims = pathImpl.join(homedir, ".local", "share", "mise", "shims");
  const installs = pathImpl.join(homedir, ".local", "share", "mise", "installs");
  const winShims = pathImpl.join(homedir, "AppData", "Local", "mise", "shims");
  const winInstalls = pathImpl.join(homedir, "AppData", "Local", "mise", "installs");
  const fromInstalls = under(installs, resolved, pathImpl, platform)
    ? installs
    : under(winInstalls, resolved, pathImpl, platform)
      ? winInstalls
      : null;
  if (fromInstalls) {
    const tool = segmentAfter(resolved, fromInstalls, pathImpl);
    if (tool && tool !== "node") return { method: "mise", path: whichPath, miseTool: tool };
  }
  if (
    under(shims, whichPath, pathImpl, platform) ||
    under(winShims, whichPath, pathImpl, platform)
  ) {
    const tool = stripExe(pathImpl.basename(whichPath), platform);
    if (tool) return { method: "mise", path: whichPath, miseTool: tool };
  }
  return null;
}

function detectScriptLayout(agent, whichPath, resolved, { homedir, platform, pathImpl }) {
  const localBin = pathImpl.join(homedir, ".local", "bin");
  if (
    !under(localBin, whichPath, pathImpl, platform) &&
    !under(localBin, resolved, pathImpl, platform)
  )
    return null;
  if (selfUpdateCommand(agent)) return { method: "script", path: whichPath };
  return null;
}

function segmentAfter(full, root, pathImpl) {
  const rel = slash(full).slice(slash(root).length).replace(/^\//, "");
  const first = rel.split("/")[0];
  return first || "";
}

function stripExe(name, platform) {
  if (platform === "win32") return name.replace(/\.exe$/i, "");
  return name;
}
