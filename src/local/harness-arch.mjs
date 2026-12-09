// @ts-check
// Arch Linux / Omarchy: pacman-owned binaries and AUR helpers (yay, paru).
// ADE never runs sudo. A pacman/AUR package is detected so the UI can name it;
// the in-app update is ADE's user-level installer, which shadows the system
// binary once ~/.local/bin or ~/.npm-global/bin is first on PATH.
import path from "node:path";

const PKG = /^[a-zA-Z0-9][a-zA-Z0-9@._+-]*$/;

/**
 * @param {string} resolved absolute path of the binary ADE will launch
 * @param {object} deps { which, run }
 * @returns {Promise<{ method: "pacman" | "aur", pacmanPkg: string, aurHelper?: string } | null>}
 */
export async function detectPacmanInstall(resolved, deps = {}) {
  if (typeof resolved !== "string" || !path.isAbsolute(resolved)) return null;
  if (typeof deps.which !== "function" || typeof deps.run !== "function") return null;
  if (!(await deps.which("pacman"))) return null;
  try {
    const qo = await deps.run("pacman", ["-Qo", resolved], { timeout: 5000 });
    if (qo?.code !== 0) return null;
    const match = String(qo.stdout ?? "").match(/is owned by (\S+)/i);
    const pkg = match?.[1];
    if (!pkg || !PKG.test(pkg)) return null;
    const foreign = await deps.run("pacman", ["-Qm", pkg], { timeout: 5000 });
    if (foreign?.code === 0) {
      const helper = (await deps.which("yay")) ? "yay" : (await deps.which("paru")) ? "paru" : null;
      return {
        method: "aur",
        pacmanPkg: pkg,
        ...(helper ? { aurHelper: helper } : {}),
      };
    }
    return { method: "pacman", pacmanPkg: pkg };
  } catch {
    return null;
  }
}

/**
 * ADE does not run sudo. Name the user-level binary that will shadow the
 * system one after PATH refresh.
 * @param {{ name?: string, bin?: string }} agent
 * @param {{ path?: string, pacmanPkg?: string }} install
 * @param {string | null} userPath
 */
export function pacmanShadowMessage(agent, install, userPath) {
  const name = agent?.name || agent?.bin || "this harness";
  const system = install?.path || "the system path";
  const pkg = install?.pacmanPkg ? ` (package ${install.pacmanPkg})` : "";
  if (userPath)
    return `${name} is also provided by pacman/AUR${pkg} at ${system}. ADE does not run sudo. It installs a user-level copy at ${userPath}, which is now first on PATH. The system binary is unchanged.`;
  return `${name} is provided by pacman/AUR${pkg} at ${system}. ADE does not run sudo. Update installs a user-level copy that shadows the system binary on PATH.`;
}
