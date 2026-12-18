export function userBinDirs(opts?: {
  platform?: NodeJS.Platform;
  homedir?: string;
  env?: NodeJS.ProcessEnv;
  exists?: (dir: string) => boolean;
}): string[];

export function loginShellPath(opts: {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  run: (bin: string, args: string[], opts?: object) => Promise<{ code: number; stdout?: string }>;
  timeout?: number;
}): Promise<string | null>;

export function mergeLoginPath(
  env: NodeJS.ProcessEnv,
  loginPath: string,
  opts?: { platform?: NodeJS.Platform },
): void;

export function applyHarnessPath(opts?: {
  platform?: NodeJS.Platform;
  homedir?: string;
  env?: NodeJS.ProcessEnv;
  npmRoot?: string | null;
  run?: (bin: string, args: string[], opts?: object) => Promise<{ code: number; stdout?: string }>;
  exists?: (dir: string) => boolean;
  login?: boolean;
}): Promise<NodeJS.ProcessEnv>;

export function npmUserPrefix(
  homedir?: string,
  opts?: { platform?: NodeJS.Platform },
): string | null;

export function isSystemNpmPrefix(prefix: string): boolean;
