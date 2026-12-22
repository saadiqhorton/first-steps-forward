// The ssh client lookup and the result shape the tunnel and the classifier share. Every ssh run is a
// long-lived session in tunnel.ts (Phase 4 and 5); nothing here starts a process.
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { statSync } from "node:fs";
import { findOnPath } from "../find-bin.ts";

export type SpawnLike = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

export type SshRunResult = {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** The executable was not found (no `ssh` on PATH, and no Windows OpenSSH install). */
  notFound: boolean;
  /** Any other failure to start the process. */
  spawnError: string | null;
  /** An error writing stdin (EPIPE when ssh exited first). Not part of stderr. */
  stdinError: string | null;
};

/** Where Windows installs the OpenSSH client as an optional feature, if its folder is not on PATH. */
const FIXED_PATHS: Partial<Record<NodeJS.Platform, string[]>> = {
  win32: ["C:\\Windows\\System32\\OpenSSH\\ssh.exe"],
};

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The ssh client: PATH first (`findOnPath`), then the Windows OpenSSH folder. A lookup only. */
export function resolveSsh(
  { env = process.env, platform = process.platform, exists = isFile }: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; exists?: (file: string) => boolean } = {},
): string | null {
  const onPath = findOnPath("ssh", { env, platform });
  if (onPath) return onPath;
  return (FIXED_PATHS[platform] ?? []).find((file) => exists(file)) ?? null;
}
