// Find a command on PATH the way a shell would, without running a shell. On Windows,
// PATH is `Path` (any case), entries are split on `;`, and a name without an extension
// is tried with each PATHEXT extension (npm installs `ade.cmd`). Elsewhere a hit must be
// an executable regular file.
import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";

export type FindOptions = {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
};

function envValue(env: NodeJS.ProcessEnv, name: string, platform: NodeJS.Platform): string | undefined {
  if (platform !== "win32") return env[name];
  const key = Object.keys(env).find((k) => k.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : env[key];
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function isExecutable(file: string): boolean {
  if (!isFile(file)) return false;
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findOnPath(name: string, { env = process.env, platform = process.platform }: FindOptions = {}): string | null {
  if (!name || /[\\/]/.test(name)) return null;
  const win = platform === "win32";
  const dirs = (envValue(env, "PATH", platform) ?? "")
    .split(win ? ";" : ":")
    .map((d) => d.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
  const exts = win
    ? (envValue(env, "PATHEXT", platform) || ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .map((e) => e.trim())
        .filter(Boolean)
    : [""];
  const hasExt = win && exts.some((e) => name.toLowerCase().endsWith(e.toLowerCase()));
  for (const dir of dirs) {
    const candidates = !win || hasExt ? [name] : [...new Set(exts.flatMap((e) => [name + e.toLowerCase(), name + e]))];
    for (const candidate of candidates) {
      const full = path.join(dir, candidate); // the host's own path rules
      if (win ? isFile(full) : isExecutable(full)) return full;
    }
  }
  return null;
}
