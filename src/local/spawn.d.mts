export function spawnCommand(
  bin: string,
  args: string[],
  options?: object,
): import("node:child_process").ChildProcess;

export function killTree(
  pid: number,
  opts?: { platform?: NodeJS.Platform; run?: typeof import("node:child_process").spawnSync },
): boolean;

export function runCommand(
  bin: string,
  args?: string[],
  opts?: object,
): Promise<{ code: number; stdout: string; stderr: string }>;

export function stopProcess(
  child: { pid?: number } | number | null | undefined,
  signal?: NodeJS.Signals,
): void;

export function lingerThenKill(
  child: import("node:child_process").ChildProcess | null | undefined,
  options?: { termMs?: number; killMs?: number },
): () => void;

export function processRunsIn(pid: number, directory: string): Promise<boolean>;

export function findOnPath(bin: string): Promise<string | null>;
