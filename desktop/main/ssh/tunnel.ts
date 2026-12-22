// The tunnel supervisor (Phase 4). One `ssh` process per connect carries the forward and the session
// script (probe, install on a yes, start, then hold). This module starts it, reads its FSF- lines, writes
// the install answer (one line, the only stdin the Desktop sends after the script), and decides "up" by
// asking the local port for /api/hello through the tunnel. A process that is alive is not "up".
// On exit it retries with backoff unless the failure cannot be fixed by retrying. Stop kills only the
// ssh children this module started, by the handles it kept. Nothing is killed by name.
import { existsSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import type { ChildProcess } from "node:child_process";
import { spawn as crossSpawn } from "cross-spawn";
import { askpassEnv, sessionArgs, validateKeyLine, validateTarget, type AuthMode, type SshEndpoint } from "./args.ts";
import { startAskpass, type AskHandler, type AskOutcome, type AskpassRun } from "./askpass.ts";
import { classifySshFailure, hostKeyChangedMessage } from "./classify.ts";
import { checkNodeVersion, installPrompt, NODE_FLOOR, SESSION_SCRIPT, type InstallPrompt } from "./ensure.ts";
import { LOCAL_PORT_MAX, LOCAL_PORT_MIN, pickLocalPort, type PortChoice } from "./ports.ts";
import { resolveSsh, type SpawnLike, type SshRunResult } from "./run.ts";

export const BACKOFF_START_MS = 1_000;
export const BACKOFF_CAP_MS = 30_000;
/** A connection that stayed up this long before it dropped starts the backoff again at 1 s. */
export const HEALTHY_RESET_MS = 60_000;
export const HELLO_POLL_MS = 500;
export const HEALTH_INTERVAL_MS = 15_000;
/** Consecutive failed health checks while the process is alive before the tunnel is treated as down. */
export const HEALTH_MISSES_BEFORE_RESTART = 2;
/** How long a key setup waits for the script's answer on the live session. */
export const KEY_SETUP_TIMEOUT_MS = 20_000;
/** Give child stdout and stderr a short drain window when a descendant keeps a pipe open. */
const EXIT_STDIO_DRAIN_MS = 250;

/** Failures that retrying cannot fix. The supervisor stops on these and shows an error with Retry. */
export const STOP_CODES: ReadonlySet<string> = new Set([
  "auth",
  "host-key-unknown",
  "host-key-changed",
  "no-node",
  "old-node",
  "node-broken",
  "port-taken",
  "install-declined",
  "install-eacces",
  "install-failed",
  "unresolved-host",
  "ssh-missing",
  "bad-target",
  "bad-port",
  // Phase 5: the person's answer ended the run, or a sign-in could not be taken. None is retried by itself.
  "cancelled",
  "host-key-rejected",
  "unverified",
  "prompt-closed",
  "askpass-failed",
  "askpass-missing",
]);

/** An unattended run that ssh refused for a missing credential. The rail offers Sign in; nothing retries. */
export const SIGN_IN_NEEDED =
  "Sign in needed. The server did not accept this computer's saved sign-in (a key or ssh-agent). Click Sign in to enter a password or passphrase.";

export function backoffDelay(attempt: number): number {
  return Math.min(BACKOFF_CAP_MS, BACKOFF_START_MS * 2 ** attempt);
}

/** Matches the Desktop's SshStatus. `offline` is a stop or a link that is down with nothing scheduled. */
export type TunnelState = "connecting" | "installing" | "starting" | "online" | "reconnecting" | "offline" | "error";

export type TunnelFailure = { code: string; message: string; detail?: string; signIn?: boolean };

export type TunnelStatus = {
  state: TunnelState;
  target: string;
  localPort: number;
  remotePort: number;
  /** Consecutive attempts since the last healthy period. */
  attempt: number;
  /** Set while `installing` and the user has to answer. */
  install?: InstallPrompt;
  /** Set while `reconnecting`: ms until the next attempt. */
  retryInMs?: number;
  /** Set for `error`, and for the last failure while `reconnecting`. */
  error?: TunnelFailure;
};

export type TunnelOptions = SshEndpoint & {
  localPort: number;
  remotePort: number;
  onStatus: (status: TunnelStatus) => void;
  /** The ssh executable. Defaults to resolveSsh(). */
  bin?: string;
  /** The remote session script. Tests can remove host-only paths from a simulated remote. */
  sessionScript?: string;
  env?: NodeJS.ProcessEnv;
  spawnImpl?: SpawnLike;
  /** Asks the local port whether /api/hello answers as FSF through the tunnel. Defaults to a real request. */
  checkHello?: (localPort: number) => Promise<boolean>;
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  /** The Node floor, `X.Y.Z`. Defaults to the root package.json engines floor. */
  nodeFloor?: string;
  /**
   * The first launch's mode: `interactive` when the person started it (prompts go to `askpass`).
   * Background reconnects are always unattended. Defaults to unattended, so nothing prompts by mistake.
   */
  auth?: AuthMode;
  /** Interactive runs only: the helper ssh runs for each prompt, the folder for its socket, and who answers. */
  askpass?: { helper: string; dir: string; handler: AskHandler; platform?: NodeJS.Platform };
  /** Key sign-in (Phase 5): the key file ssh adds with `-i`. Set only once the server accepted the key. */
  identityFile?: string;
};

/** How a key setup ended: the script's own answer, or why it could not be asked (the session ended, or it timed out). */
export type KeyInstall = { ok: true; result: "added" | "present" } | { ok: false; message: string };

type ExitInfo = { code: number | null; signal: NodeJS.Signals | null; spawnError?: string; notFound?: boolean };

/** One ssh process and what its output said. Events from a replaced process are ignored. */
type Session = {
  child: ChildProcess;
  partial: string;
  stderr: string;
  helloSeen: boolean;
  asking: boolean;
  /** The script's `FSF-FAIL <code> [arg]`, once seen. */
  fail?: { code: string; arg?: string };
  /** A Node version below the floor, from the probe's `FSF-STEP node ok`. Set before any prompt. */
  oldNode?: string;
  unreadableNode?: string;
  unhealthy: boolean;
  /** The sign-in channel of an interactive run; null for an unattended run. */
  askpass: AskpassRun | null;
  stdinError?: string;
  onlineSince: number | null;
  healthMisses: number;
  ended: boolean;
  /** Key setup: the one pending answer from the script's `FSF-KEY` line, or a session that ended first. */
  keyWaiter?: (outcome: "added" | "present" | "failed" | "gone") => void;
};

const defaultSpawn: SpawnLike = (command, args, options) => crossSpawn(command, [...args], options);

/** Whether nothing on this machine holds the loopback port. Used to build the free-port snapshot. */
export function isFreeLoopbackPort(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () => server.close(() => resolve(true)));
  });
}

/**
 * The local port for a tunnel, chosen by ports.ts pickLocalPort. The free ports are taken once, as a
 * snapshot, because pickLocalPort is synchronous. A saved port that is held by our own tunnel is reused;
 * a port held by anything else is never forwarded onto, and a new one is picked (changed: true).
 */
export async function chooseLocalPort(
  saved: number | null | undefined,
  opts: { isOwnTunnel: (port: number) => boolean; isFreePort?: (port: number) => Promise<boolean> },
): Promise<PortChoice> {
  const free = new Set<number>();
  const check = opts.isFreePort ?? isFreeLoopbackPort;
  for (let port = LOCAL_PORT_MIN; port <= LOCAL_PORT_MAX; port++) {
    if (await check(port)) free.add(port);
  }
  return pickLocalPort(saved, { isFree: (port) => free.has(port), isOwnTunnel: opts.isOwnTunnel });
}

/** True when /api/hello on the local port answers 200 with `fsf: true`. Any error is a no. */
export function checkHelloThrough(localPort: number, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port: localPort, path: "/api/hello", timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => {
        try {
          resolve(res.statusCode === 200 && JSON.parse(body).fsf === true);
        } catch {
          resolve(false);
        }
      });
      res.on("error", () => resolve(false));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
  });
}

function keepTail(text: string, max = 8 * 1024): string {
  return text.length > max ? text.slice(text.length - max) : text;
}

function floorText(floor: string): string {
  return floor.split(".").slice(0, 2).join(".");
}

/** The user-facing text for an FSF- failure code the session printed. Mirrors ensure.ts wording. */
function failMessage(code: string, host: string, port: number, floor: string): string {
  switch (code) {
    case "no-node":
      return `Node.js isn't on PATH on ${host}, and none of the usual places has it. Install Node.js ${floorText(floor)} or newer there, then try again.`;
    case "node-broken":
      return `Node.js is on PATH on ${host} but did not run. Check that node works in a login shell there.`;
    case "port-taken":
      return `Something other than FSF answers port ${port} on ${host}. Pick another remote port.`;
    case "install-declined":
      return `FSF was not installed on ${host}, so nothing was started.`;
    case "install-eacces":
      return `npm can't write to its global folder on ${host} (EACCES), so FSF was not installed. FSF Desktop never uses sudo.`;
    case "install-failed":
      return `npm could not install FSF on ${host}. The npm output is below.`;
    case "start-timeout":
      return `FSF did not answer on port ${port} on ${host} after it started. The end of its log is below.`;
    case "no-fsf":
      return `fsf is not on PATH on ${host} any more, so FSF could not start. Try again.`;
    case "bad-port":
      return "The remote port is not a number. This is a bug in FSF Desktop.";
    default:
      return `FSF could not connect on ${host} (FSF-FAIL ${code}).`;
  }
}

/**
 * The failure for an interactive run whose sign-in the person answered or that could not be taken. Null
 * while nothing was asked (the run then fails as ssh says). `pending`: ssh went away with a prompt open.
 */
function askpassFailure(outcome: AskOutcome, host: string): TunnelFailure | null {
  switch (outcome) {
    case "pending":
      return { code: "prompt-closed", message: "The server stopped waiting. Try again." };
    case "cancel":
      return { code: "cancelled", message: "Sign-in cancelled." };
    case "rejected":
      return { code: "host-key-rejected", message: `You didn't accept ${host}'s host key, so FSF didn't connect.` };
    case "unverified":
      return { code: "unverified", message: "Password sign-in is not verified on Windows; use a key or the agent." };
    case "changed":
      return { code: "host-key-changed", message: hostKeyChangedMessage(host) };
    case "bad-nonce":
    case "bad-request":
    case "error":
      return { code: "askpass-failed", message: `FSF Desktop could not take the sign-in prompt (${outcome}). Try again.` };
    default:
      return null;
  }
}

export class Tunnel {
  private readonly opts: TunnelOptions;
  private readonly bin: string | null;
  private readonly spawnImpl: SpawnLike;
  private readonly checkHello: (localPort: number) => Promise<boolean>;
  private readonly now: () => number;
  private readonly later: (fn: () => void, ms: number) => unknown;
  private readonly cancel: (handle: unknown) => void;
  private readonly floor: string;
  private readonly env: NodeJS.ProcessEnv;
  private session: Session | null = null;
  /** The validated ssh target, set by start(). */
  private target = "";
  private attempt = 0;
  private stopped = true;
  private timers = new Set<unknown>();
  /** Every ssh child this tunnel started, by pid, in order. Tests check that only these were killed. */
  readonly pids: number[] = [];

  constructor(opts: TunnelOptions) {
    this.opts = opts;
    this.bin = opts.bin ?? resolveSsh();
    this.spawnImpl = opts.spawnImpl ?? defaultSpawn;
    this.checkHello = opts.checkHello ?? ((port) => checkHelloThrough(port));
    this.now = opts.now ?? (() => Date.now());
    this.later = opts.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
    this.cancel = opts.clearTimeout ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.floor = opts.nodeFloor ?? NODE_FLOOR;
    this.env = opts.env ?? process.env;
  }

  /** Starts the connection. A call while one is running does nothing. */
  start(): void {
    if (this.session || this.timers.size > 0) return;
    this.stopped = false;
    this.attempt = 0;
    const checked = validateTarget(this.opts.target);
    if (!checked.ok) return this.emit("error", { error: { code: "bad-target", message: checked.error } });
    if (!this.bin) {
      return this.emit("error", {
        error: { code: "ssh-missing", message: "ssh was not found. Install the OpenSSH client: on Windows, add the OpenSSH Client optional feature; macOS and Linux include it." },
      });
    }
    this.target = checked.target;
    this.launch(checked.target, this.bin, this.opts.auth ?? "unattended");
  }

  /** Retry after an error or a stop. Same as start(), with the backoff reset. */
  retry(): void {
    this.start();
  }

  /**
   * The user's answer to `FSF-ASK install`. Writes one line, `install` or `skip`, to the ssh stdin. Returns
   * false when no question is open, so a late click cannot write anything.
   */
  answer(install: boolean): boolean {
    const s = this.session;
    if (!s || !s.asking || !s.child.stdin) return false;
    s.asking = false;
    s.child.stdin.write(install ? "install\n" : "skip\n");
    this.emit("installing");
    return true;
  }

  /** Stop or Disconnect. Kills only the ssh children this tunnel started. The remote FSF keeps running. */
  stop(): void {
    this.stopped = true;
    this.clearTimers();
    const s = this.session;
    this.session = null;
    if (s) {
      s.ended = true;
      s.askpass?.close();
      if (s.child.exitCode === null && s.child.signalCode === null) s.child.kill();
    }
    this.attempt = 0;
    this.emit("offline");
  }

  private launch(target: string, bin: string, auth: AuthMode): void {
    this.clearTimers();
    // An interactive run gets its own sign-in channel (one nonce per run) and the askpass variables.
    // An unattended run gets the environment as it is: BatchMode=yes stops any prompt before it starts.
    let run: AskpassRun | null = null;
    let env = this.env;
    if (auth === "interactive") {
      const ask = this.opts.askpass;
      if (!ask || !existsSync(ask.helper)) {
        this.emit("error", {
          error: { code: "askpass-missing", message: "FSF Desktop's sign-in helper is missing, so it can't ask for a password. Reinstall FSF Desktop, or use a key or the agent." },
        });
        return;
      }
      try {
        run = startAskpass({ dir: ask.dir, handler: ask.handler, ...(ask.platform ? { platform: ask.platform } : {}) });
      } catch (error) {
        this.emit("error", { error: { code: "askpass-failed", message: error instanceof Error ? error.message : String(error) } });
        return;
      }
      env = { ...this.env, ...askpassEnv({ helper: ask.helper, channel: run.channel, nonce: run.nonce }) };
    }
    let child: ChildProcess;
    try {
      child = this.spawnImpl(
        bin,
        sessionArgs({
          target,
          ...(this.opts.port !== undefined ? { port: this.opts.port } : {}),
          localPort: this.opts.localPort,
          remotePort: this.opts.remotePort,
          script: this.opts.sessionScript ?? SESSION_SCRIPT,
          nodeFloor: this.floor,
          auth,
          ...(this.opts.identityFile ? { identityFile: this.opts.identityFile } : {}),
        }),
        { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
      );
    } catch (error) {
      run?.close();
      this.emit("error", { error: { code: "ssh-start", message: `ssh could not start: ${error instanceof Error ? error.message : String(error)}` } });
      return;
    }
    if (typeof child.pid === "number") this.pids.push(child.pid);
    const s: Session = { child, partial: "", stderr: "", helloSeen: false, asking: false, unhealthy: false, onlineSince: null, healthMisses: 0, ended: false, askpass: run };
    this.session = s;
    child.stdin?.on("error", (error: NodeJS.ErrnoException) => {
      s.stdinError = error.code ?? error.message; // a write after ssh exited (EPIPE); the exit event reports the outcome
    });
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => this.onStdout(s, chunk, target));
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => (s.stderr = keepTail(s.stderr + chunk)));
    child.on("error", (error: NodeJS.ErrnoException) =>
      this.onExit(s, {
        code: null,
        signal: null,
        spawnError: error.code === "ENOENT" ? "ssh was not found" : error.message,
        notFound: error.code === "ENOENT",
      }),
    );
    // `exit` can precede the last stdout/stderr chunks. `close` follows the stream drain;
    // keep a delayed exit fallback in case a descendant leaves a pipe open.
    child.on("exit", (code, signal) =>
      this.schedule(() => this.onExit(s, { code, signal }), EXIT_STDIO_DRAIN_MS),
    );
    child.on("close", (code, signal) => this.onExit(s, { code, signal }));
    this.emit("connecting");
  }

  private onStdout(s: Session, chunk: string, target: string): void {
    s.partial += chunk;
    for (;;) {
      const at = s.partial.indexOf("\n");
      if (at < 0) break;
      const line = s.partial.slice(0, at).trim();
      s.partial = s.partial.slice(at + 1);
      if (this.session !== s) return;
      this.onLine(s, line, target);
    }
  }

  private onLine(s: Session, line: string, target: string): void {
    let m: RegExpExecArray | null;
    if ((m = /^FSF-STEP node ok (\S+)$/.exec(line))) {
      const check = checkNodeVersion(m[1] as string, this.floor);
      if (!check.ok) {
        if (check.reason === "old") s.oldNode = m[1];
        else s.unreadableNode = m[1];
        s.child.kill(); // the session would stop too; killing here keeps FSF from starting on this Node
      }
      return;
    }
    if ((m = /^FSF-KEY (added|present|failed)$/.exec(line))) {
      const waiter = s.keyWaiter;
      s.keyWaiter = undefined;
      waiter?.(m[1] as "added" | "present" | "failed");
      return;
    }
    if (line === "FSF-ASK install") {
      if (s.oldNode !== undefined || s.unreadableNode !== undefined || s.fail) return;
      s.asking = true;
      this.emit("installing", { install: installPrompt(target) });
      return;
    }
    if (line === "FSF-STEP hello up") {
      if (s.helloSeen) return; // one poll chain per run, even if the script repeats the line
      s.helloSeen = true;
      this.emit("starting");
      this.schedule(() => this.pollHello(s), HELLO_POLL_MS);
      return;
    }
    if ((m = /^FSF-FAIL (\S+)(?: (\S+))?$/.exec(line))) s.fail ??= { code: m[1] as string, arg: m[2] };
  }

  private pollHello(s: Session): void {
    if (this.session !== s) return;
    void this.checkHello(this.opts.localPort).then((ok) => {
      if (this.session !== s || s.ended) return;
      if (ok) this.goOnline(s);
      else this.schedule(() => this.pollHello(s), HELLO_POLL_MS);
    });
  }

  private goOnline(s: Session): void {
    s.onlineSince = this.now();
    s.healthMisses = 0;
    this.emit("online");
    this.schedule(() => this.healthCheck(s), HEALTH_INTERVAL_MS);
  }

  /** While the process is alive, "up" still needs an answer from the port. Two misses and we restart it. */
  private healthCheck(s: Session): void {
    if (this.session !== s || s.ended) return;
    void this.checkHello(this.opts.localPort).then((ok) => {
      if (this.session !== s || s.ended) return;
      s.healthMisses = ok ? 0 : s.healthMisses + 1;
      if (s.healthMisses >= HEALTH_MISSES_BEFORE_RESTART) {
        s.unhealthy = true;
        if (s.child.exitCode === null && s.child.signalCode === null) s.child.kill();
        return;
      }
      this.schedule(() => this.healthCheck(s), HEALTH_INTERVAL_MS);
    });
  }

  private failureOf(s: Session, info: ExitInfo, target: string): TunnelFailure | null {
    const host = target.includes("@") ? target.slice(target.lastIndexOf("@") + 1) : target;
    // ssh's own text is shown only after the one-run answers are taken out of it.
    const redact = (text: string): string => (s.askpass ? s.askpass.redact(text) : text);
    if (s.oldNode !== undefined) {
      return { code: "old-node", message: `${host} has Node.js ${s.oldNode}. FSF needs Node.js ${floorText(this.floor)} or newer. Update Node on that host, then try again.` };
    }
    if (s.unreadableNode !== undefined) {
      return { code: "node-broken", message: `${host} printed "${s.unreadableNode}" as its Node version, which FSF can't check.` };
    }
    if (s.fail) {
      const detail = s.stderr.trim() ? redact(s.stderr.trim().slice(-800)) : undefined;
      return { code: s.fail.code, message: failMessage(s.fail.code, host, this.opts.remotePort, this.floor), detail };
    }
    // Only a run that never came online failed its sign-in. Once it is online, a later drop is an ordinary
    // drop, even if an earlier stray request was refused.
    if (s.askpass && !s.unhealthy && s.onlineSince === null) {
      const asked = askpassFailure(s.askpass.outcome(), host);
      if (asked) return asked;
    }
    if (s.unhealthy) return null;
    const result: SshRunResult = {
      code: info.code,
      signal: info.signal,
      stdout: "",
      stderr: s.stderr,
      timedOut: false,
      notFound: info.notFound ?? false,
      spawnError: info.spawnError ?? null,
      stdinError: null,
    };
    const ssh = classifySshFailure(result, target);
    if (!ssh) return null;
    const detail = ssh.detail ? redact(ssh.detail) : undefined;
    // A background run that ssh refused for a credential is "Sign in needed": the same error, with Sign in.
    if (ssh.code === "auth" && s.askpass === null) {
      return { code: ssh.code, message: SIGN_IN_NEEDED, detail, signIn: true };
    }
    return { code: ssh.code, message: redact(ssh.message), detail };
  }

  /**
   * Key sign-in (Phase 5), in the same ssh session: writes FSF's public key line to its stdin, once, and
   * waits for the script's `FSF-KEY` answer. Only a validated ssh-ed25519 line is written, and only while
   * the session is online. The line never goes in an argv or env.
   */
  installKey(line: string): Promise<KeyInstall> {
    const s = this.session;
    if (!s || s.ended || s.onlineSince === null || !s.child.stdin) {
      return Promise.resolve({ ok: false, message: "Connect to the server first, then set up key sign-in." });
    }
    const checked = validateKeyLine(line);
    if (!checked.ok) return Promise.resolve({ ok: false, message: checked.error });
    if (s.keyWaiter) return Promise.resolve({ ok: false, message: "A key setup is already running." });
    return new Promise<KeyInstall>((resolve) => {
      let done = false;
      const finish = (outcome: "added" | "present" | "failed" | "gone" | "timeout") => {
        if (done) return;
        done = true;
        if (s.keyWaiter === waiter) s.keyWaiter = undefined;
        if (outcome === "added" || outcome === "present") resolve({ ok: true, result: outcome });
        else if (outcome === "failed")
          resolve({ ok: false, message: "The server could not add the key to ~/.ssh/authorized_keys. Check that its home folder and ~/.ssh are writable." });
        else if (outcome === "gone") resolve({ ok: false, message: "The connection ended before the key was added. Connect again and retry." });
        else resolve({ ok: false, message: "The server did not answer the key setup in time. Connect again and retry." });
      };
      const waiter = (outcome: "added" | "present" | "failed" | "gone") => finish(outcome);
      s.keyWaiter = waiter;
      this.schedule(() => finish("timeout"), KEY_SETUP_TIMEOUT_MS);
      s.child.stdin?.write(`${checked.line}\n`);
    });
  }

  private onExit(s: Session, info: ExitInfo): void {
    if (this.session !== s || s.ended) return;
    s.ended = true;
    this.session = null;
    const keyWaiter = s.keyWaiter;
    s.keyWaiter = undefined;
    keyWaiter?.("gone");
    this.clearTimers();
    if (this.stopped) {
      s.askpass?.close();
      return this.emit("offline");
    }
    const failure = this.failureOf(s, info, this.target);
    s.askpass?.close();
    if (failure && STOP_CODES.has(failure.code)) return this.emit("error", { error: failure });
    if (s.onlineSince !== null && this.now() - s.onlineSince >= HEALTHY_RESET_MS) this.attempt = 0;
    const delay = backoffDelay(this.attempt);
    this.attempt += 1;
    this.emit("reconnecting", { retryInMs: delay, error: failure ?? undefined });
    const bin = this.bin;
    this.schedule(() => {
      if (this.stopped || !bin) return;
      this.launch(this.target, bin, "unattended");
    }, delay);
  }

  private schedule(fn: () => void, ms: number): void {
    const handle = this.later(() => {
      this.timers.delete(handle);
      fn();
    }, ms);
    this.timers.add(handle);
  }

  private clearTimers(): void {
    for (const handle of this.timers) this.cancel(handle);
    this.timers.clear();
  }

  private emit(state: TunnelState, extra: { install?: InstallPrompt; retryInMs?: number; error?: TunnelFailure } = {}): void {
    this.opts.onStatus({
      state,
      target: this.opts.target,
      localPort: this.opts.localPort,
      remotePort: this.opts.remotePort,
      attempt: this.attempt,
      ...extra,
    });
  }
}
