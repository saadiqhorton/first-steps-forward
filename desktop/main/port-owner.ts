// Stopping an ADE this app did not start and that is too old to have POST /api/shutdown: find the
// process listening on the local port, make sure it is ADE (node running ADE's start script or
// `ade` bin), and only then ask it to stop, forcefully after a timeout. Anything else on the port
// is left alone and named in the error. Every command is an argv array, never a shell line:
//   Windows  powershell.exe Get-NetTCPConnection + Get-CimInstance Win32_Process (netstat -ano fallback)
//   Linux    ss -ltnpH (lsof fallback), command line from /proc/<pid>/cmdline
//   macOS    lsof -nP -iTCP:<port> -sTCP:LISTEN -Fp, command line from ps
import { spawn } from "cross-spawn";
import { readFileSync } from "node:fs";

export type Run = (cmd: string, args: string[], timeoutMs?: number) => Promise<{ code: number | null; stdout: string; stderr: string }>;

export type PortOwner = { pid: number; argv: string[] | null; commandLine: string | null };

export type StopOwnerResult = { ok: true; pid: number } | { ok: false; message: string };

export type PortOwnerOptions = {
  platform?: NodeJS.Platform;
  run?: Run;
  readCmdline?: (pid: number) => string | null;
  alive?: (pid: number) => boolean;
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  /** How long a polite stop gets before the forceful one. */
  graceMs?: number;
  pollMs?: number;
};

export const runCommand: Run = (cmd, args, timeoutMs = 10_000) =>
  new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cmd, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      resolve({ code: null, stdout: "", stderr: (error as Error).message });
      return;
    }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: stderr || error.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });

const unique = (pids: number[]) => [...new Set(pids.filter((p) => Number.isInteger(p) && p > 0))];
const endsWithPort = (address: string, port: number) => new RegExp(`[:.]${port}$`).test(address.trim());

/** `ss -ltnpH`: `LISTEN 0 511 127.0.0.1:3100 0.0.0.0:* users:(("node",pid=1234,fd=21))`. */
export function parseSs(output: string, port: number): number[] {
  const pids: number[] = [];
  for (const line of output.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5 || !endsWithPort(cols[3] ?? "", port)) continue;
    for (const m of line.matchAll(/pid=(\d+)/g)) pids.push(Number(m[1]));
  }
  return unique(pids);
}

/** `lsof -Fp`: one `p<pid>` line per process. */
export function parseLsof(output: string): number[] {
  return unique([...output.matchAll(/^p(\d+)$/gm)].map((m) => Number(m[1])));
}

/**
 * `netstat -ano` on Windows: `TCP  127.0.0.1:3100  0.0.0.0:0  LISTENING  1234`. The state is
 * translated on non-English Windows, so a listener is told by its foreign address (`…:0`).
 */
export function parseNetstat(output: string, port: number): number[] {
  const pids: number[] = [];
  for (const line of output.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols[0]?.toUpperCase() !== "TCP" || cols.length < 5) continue;
    if (!endsWithPort(cols[1] ?? "", port) || !/:0$/.test(cols[2] ?? "")) continue;
    pids.push(Number(cols[cols.length - 1]));
  }
  return unique(pids);
}

/** The PowerShell script's JSON: one object, or an array when several listen. */
export function parsePowerShell(output: string): { pid: number; commandLine: string | null }[] {
  const text = output.trim();
  if (!text) return [];
  const parsed: unknown = JSON.parse(text);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const out: { pid: number; commandLine: string | null }[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const pid = Number(o["pid"]);
    if (!Number.isInteger(pid) || pid <= 0 || out.some((x) => x.pid === pid)) continue;
    out.push({ pid, commandLine: typeof o["commandLine"] === "string" ? o["commandLine"] : null });
  }
  return out;
}

/** A Windows command line split the way the C runtime does (quotes group, `\"` is a quote). */
export function splitWindowsCommandLine(line: string): string[] {
  const args: string[] = [];
  let cur = "";
  let quoted = false;
  let started = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\") {
      let n = 0;
      while (line[i] === "\\") {
        n++;
        i++;
      }
      if (line[i] === '"') {
        cur += "\\".repeat(Math.floor(n / 2));
        if (n % 2) cur += '"';
        else {
          quoted = !quoted;
        }
        started = true;
      } else {
        cur += "\\".repeat(n);
        i--;
        started = true;
      }
    } else if (c === '"') {
      quoted = !quoted;
      started = true;
    } else if (/\s/.test(c ?? "") && !quoted) {
      if (started) args.push(cur);
      cur = "";
      started = false;
    } else {
      cur += c;
      started = true;
    }
  }
  if (started) args.push(cur);
  return args;
}

const base = (p: string) => (p.replace(/\\/g, "/").split("/").pop() ?? "").toLowerCase();
const norm = (p: string) => p.replace(/\\/g, "/");
const ADE_PACKAGE = /^@dezignerdrugz\/ade(@[\w.-]+)?$/;

/**
 * Is this command line ADE? node (node.exe, nodejs) running ADE's start script
 * (scripts/start-local.mjs), the `ade` bin (bin/ade.mjs, a global or node_modules/.bin `ade`
 * link), anything inside the @dezignerdrugz/ade package, or npm/npx running that package.
 */
export function isAdeCommand(argv: string[]): boolean {
  const exe = base(argv[0] ?? "").replace(/\.exe$/, "");
  if (exe !== "node" && exe !== "nodejs") return false;
  // Node's own options come first; the script is the first argument that isn't one.
  let i = 1;
  while (i < argv.length && (argv[i] ?? "").startsWith("-")) i++;
  const script = norm(argv[i] ?? "");
  if (!script) return false;
  if (/(^|\/)scripts\/start-local\.mjs$/.test(script)) return true;
  if (/(^|\/)\.?bin\/ade(\.mjs|\.cmd)?$/i.test(script)) return true;
  if (/(^|\/)node_modules\/@dezignerdrugz\/ade\//.test(script)) return true;
  if (/(^|\/)(npx-cli|npm-cli)\.js$/.test(script) || /(^|\/)bin\/(npx|npm)$/.test(script))
    return argv.slice(i + 1).some((a) => ADE_PACKAGE.test(a));
  return false;
}

function cmdlineFromProc(pid: number): string | null {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8");
  } catch {
    return null;
  }
}

const shown = (line: string) => (line.length > 160 ? `${line.slice(0, 157)}…` : line);

/** PowerShell: listener pids and their command lines in one call. `port` is a checked integer. */
export const powershellScript = (port: number) =>
  `$ErrorActionPreference = 'Stop'; ` +
  `$pids = @(Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object -ExpandProperty OwningProcess -Unique); ` +
  `@($pids | ForEach-Object { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$_"; [pscustomobject]@{ pid = [int]$_; commandLine = $p.CommandLine } }) | ConvertTo-Json -Compress`;

const cimScript = (pid: number) =>
  `$ErrorActionPreference = 'Stop'; (Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`;

const PS_ARGS = ["-NoProfile", "-NonInteractive", "-Command"];

/** Who listens on `port`, with their command lines. `null` command line: it couldn't be read. */
export async function findPortOwners(port: number, opts: PortOwnerOptions = {}): Promise<PortOwner[] | { error: string }> {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return { error: `Invalid port ${port}.` };
  const platform = opts.platform ?? process.platform;
  const run = opts.run ?? runCommand;
  if (platform === "win32") {
    const ps = await run("powershell.exe", [...PS_ARGS, powershellScript(port)], 20_000);
    if (ps.code === 0) {
      try {
        return parsePowerShell(ps.stdout).map(({ pid, commandLine }) => ({ pid, commandLine, argv: commandLine ? splitWindowsCommandLine(commandLine) : null }));
      // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
      } catch {
        /* fall through to netstat */
      }
    }
    const ns = await run("netstat", ["-ano"]);
    if (ns.code !== 0) return { error: `Couldn't list what listens on port ${port}: ${(ps.stderr || ns.stderr).trim() || "PowerShell and netstat failed"}.` };
    const owners: PortOwner[] = [];
    for (const pid of parseNetstat(ns.stdout, port)) {
      const cim = await run("powershell.exe", [...PS_ARGS, cimScript(pid)], 20_000);
      const commandLine = cim.code === 0 && cim.stdout.trim() ? cim.stdout.trim() : null;
      owners.push({ pid, commandLine, argv: commandLine ? splitWindowsCommandLine(commandLine) : null });
    }
    return owners;
  }
  let pids: number[] = [];
  if (platform === "linux") {
    const ss = await run("ss", ["-ltnpH"]);
    if (ss.code === 0) pids = parseSs(ss.stdout, port);
  }
  if (pids.length === 0) {
    const lsof = await run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"]);
    // lsof exits 1 when nothing matches.
    if (lsof.code === 0) pids = parseLsof(lsof.stdout);
  }
  const owners: PortOwner[] = [];
  for (const pid of pids) {
    let argv: string[] | null = null;
    const raw = platform === "linux" ? (opts.readCmdline ?? cmdlineFromProc)(pid) : null;
    if (raw) argv = raw.split("\0").filter(Boolean);
    else {
      const ps = await run("ps", ["-ww", "-o", "command=", "-p", String(pid)]);
      // ps joins argv with spaces: good enough to recognise ADE, never used to run anything.
      if (ps.code === 0 && ps.stdout.trim()) argv = ps.stdout.trim().split(/\s+/);
    }
    owners.push({ pid, argv, commandLine: argv ? argv.join(" ") : null });
  }
  return owners;
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * Stop the ADE listening on `port` (an old one without POST /api/shutdown), only after its
 * command line says it is ADE. Polite first (taskkill /T, SIGTERM), forceful after `graceMs`.
 */
export async function stopPortOwner(port: number, opts: PortOwnerOptions = {}): Promise<StopOwnerResult> {
  const platform = opts.platform ?? process.platform;
  const run = opts.run ?? runCommand;
  const alive = opts.alive ?? isAlive;
  const kill = opts.kill ?? ((pid: number, signal: NodeJS.Signals) => process.kill(pid, signal));
  const graceMs = opts.graceMs ?? 5000;
  const pollMs = opts.pollMs ?? 200;
  const found = await findPortOwners(port, opts);
  if ("error" in found) return { ok: false, message: found.error };
  if (found.length === 0)
    return { ok: false, message: `Couldn't find the process listening on port ${port}${platform === "win32" ? "" : " (it may belong to another user)"}, so ADE wasn't stopped.` };
  if (found.length > 1) return { ok: false, message: `${found.length} processes listen on port ${port}, so ADE Desktop left them alone.` };
  const owner = found[0]!;
  if (!owner.argv || !owner.commandLine)
    return { ok: false, message: `Couldn't read the command line of process ${owner.pid} on port ${port}, so ADE Desktop left it alone.` };
  if (!isAdeCommand(owner.argv))
    return { ok: false, message: `Port ${port} is used by \`${shown(owner.commandLine)}\` (process ${owner.pid}), which isn't ADE, so ADE Desktop left it alone.` };
  const pid = owner.pid;
  const gone = async (ms: number) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (!alive(pid)) return true;
      await new Promise((r) => setTimeout(r, pollMs));
    }
    return !alive(pid);
  };
  if (platform === "win32") {
    await run("taskkill", ["/pid", String(pid), "/T"]);
    if (await gone(graceMs)) return { ok: true, pid };
    const forced = await run("taskkill", ["/pid", String(pid), "/T", "/F"]);
    if (await gone(graceMs)) return { ok: true, pid };
    return { ok: false, message: `ADE (process ${pid}) didn't stop: ${(forced.stderr || forced.stdout).trim() || "taskkill failed"}.` };
  }
  try {
    kill(pid, "SIGTERM");
  } catch (error) {
    return { ok: false, message: `Couldn't stop ADE (process ${pid}): ${(error as Error).message}` };
  }
  if (await gone(graceMs)) return { ok: true, pid };
  try {
    kill(pid, "SIGKILL");
  // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
  } catch {
    /* gone meanwhile */
  }
  if (await gone(graceMs)) return { ok: true, pid };
  return { ok: false, message: `ADE (process ${pid}) didn't stop.` };
}

