// FSF on this computer. If something FSF already answers on the local port, connect to
// it instead of starting a second one. Otherwise find `fsf` on PATH and spawn it with an
// argv array (no shell); `npx -y @dezignerdrugz/first-steps-forward@latest` only when the user confirmed it.
// Stop: a process this instance started is killed; any other FSF is asked to stop
// (POST /api/shutdown), and one too old for that is stopped by its pid once its command
// line says it is FSF (port-owner.ts). On quit FSF is left running, since an agent may be
// mid-turn: it is not tied to this app (detached on POSIX, see spawnOptionsFor) and writes
// to a log file rather than to a pipe that would break when the app exits. That file's tail
// is what the connect screen's Output view shows; nothing opens a terminal window.
import { spawn } from "cross-spawn";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { closeSync, fstatSync, mkdirSync, openSync, readSync, writeSync } from "node:fs";
import path from "node:path";
import type { LocalState, StopLocalResult } from "../shared/types.ts";
import { findOnPath } from "./find-bin.ts";
import { stopPortOwner, type StopOwnerResult } from "./port-owner.ts";
import { probeFsf, type ProbeResult } from "./probe.ts";
import { requestOf } from "./server-update.ts";

/** Always `@latest`: without a tag npx may reuse the copy it cached, an old version. */
export const NPX_PACKAGE = "@dezignerdrugz/first-steps-forward@latest";

export type LocalFsfOptions = {
  port: number;
  logDir: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  probe?: (origin: string) => Promise<ProbeResult>;
  onChange?: (state: LocalState) => void;
  readyTimeoutMs?: number;
  npxReadyTimeoutMs?: number;
  pollMs?: number;
  /** How often the Output tail is re-read while this instance owns an FSF. */
  tailMs?: number;
  /** How long a stopped FSF may keep answering on the port. */
  stopTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  stopPortOwner?: (port: number) => Promise<StopOwnerResult>;
};

/** Lines kept for the Output view, and how much of the log file's end is read to get them. */
const TAIL_LINES = 200;
const TAIL_BYTES = 64 * 1024;

/**
 * Spawn options for FSF. On Windows a detached child has no console, so cmd.exe (which runs
 * fsf.cmd/npx.cmd) gives every console program it starts its own visible window. Not detached,
 * the child gets one hidden console that all descendants inherit; the node processes outlive
 * the app anyway, since libuv's job object only kills the direct child. POSIX needs `detached`
 * for the process-group kill.
 */
export function spawnOptionsFor(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  fd: number,
): SpawnOptions {
  return { env, detached: platform !== "win32", windowsHide: true, stdio: ["ignore", fd, fd] };
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");

export class LocalFsf {
  readonly origin: string;
  readonly logFile: string;
  #opts: Required<Omit<LocalFsfOptions, "onChange">> & Pick<LocalFsfOptions, "onChange">;
  #state: LocalState;
  #child: ChildProcess | null = null;
  #startToken = 0;
  #tailTimer: NodeJS.Timeout | null = null;

  constructor(opts: LocalFsfOptions) {
    this.#opts = {
      env: process.env,
      platform: process.platform,
      probe: (origin) => probeFsf(origin, { timeoutMs: 1200 }),
      readyTimeoutMs: 60_000,
      npxReadyTimeoutMs: 180_000,
      pollMs: 400,
      tailMs: 1000,
      stopTimeoutMs: 15_000,
      fetchImpl: fetch,
      stopPortOwner: (port) => stopPortOwner(port, { platform: opts.platform ?? process.platform }),
      ...opts,
    };
    this.origin = `http://127.0.0.1:${opts.port}`;
    this.logFile = path.join(opts.logDir, "local-fsf.log");
    this.#state = {
      port: opts.port,
      display: `localhost:${opts.port}`,
      status: "checking",
      owned: false,
      via: null,
      log: [],
      logFrom: "here",
      error: null,
    };
  }

  get state(): LocalState {
    return { ...this.#state, log: [...this.#state.log] };
  }

  /** Read through a method: the status changes across awaits, which TypeScript can't see. */
  #status(): LocalState["status"] {
    return this.#state.status;
  }

  #set(patch: Partial<LocalState>) {
    this.#state = { ...this.#state, ...patch };
    this.#opts.onChange?.(this.state);
  }

  /** The last lines of the log file, ANSI-stripped. Reads only the file's last 64 KB. */
  #tail(): string[] {
    let fd: number | null = null;
    try {
      fd = openSync(this.logFile, "r");
      const size = fstatSync(fd).size;
      const len = Math.min(size, TAIL_BYTES);
      const buf = Buffer.alloc(len);
      let got = 0;
      while (got < len) {
        const n = readSync(fd, buf, got, len - got, size - len + got);
        if (n <= 0) break;
        got += n;
      }
      const lines = buf.subarray(0, got).toString("utf8").replace(ANSI, "").split(/\r?\n/);
      if (size > len) lines.shift(); // the first line is probably cut in half
      return lines
        .map((l) => l.trimEnd())
        .filter(Boolean)
        .slice(-TAIL_LINES);
    } catch {
      return [];
    } finally {
      if (fd !== null) closeSync(fd);
    }
  }

  /** The command line written at the top of the log, which the tail may have scrolled past. */
  #launchLine(): string {
    let fd: number | null = null;
    try {
      fd = openSync(this.logFile, "r");
      const buf = Buffer.alloc(512);
      const got = readSync(fd, buf, 0, buf.length, 0);
      return buf.subarray(0, got).toString("utf8").split(/\r?\n/, 1)[0] ?? "";
    } catch {
      return "";
    } finally {
      if (fd !== null) closeSync(fd);
    }
  }

  /** Re-read the tail; push state only when it changed. */
  #syncLog() {
    const log = this.#tail();
    const logFrom = this.#state.owned ? "here" : "earlier";
    const cur = this.#state;
    if (
      cur.logFrom === logFrom &&
      cur.log.length === log.length &&
      cur.log.every((l, i) => l === log[i])
    )
      return;
    this.#set({ log, logFrom });
  }

  /** Keep the tail fresh while this instance owns an FSF; the timer never keeps the app alive. */
  #watchLog() {
    if (this.#tailTimer) return;
    this.#tailTimer = setInterval(() => {
      if (!this.#state.owned || !this.#child) return this.#unwatchLog();
      this.#syncLog();
    }, this.#opts.tailMs);
    this.#tailTimer.unref();
  }

  #unwatchLog() {
    if (this.#tailTimer) clearInterval(this.#tailTimer);
    this.#tailTimer = null;
  }

  /** Re-check whether FSF answers on the local port. Leaves a start in progress alone. */
  async refresh(): Promise<LocalState> {
    if (this.#state.status === "starting") return this.state;
    const result = await this.#opts.probe(this.origin);
    if (this.#status() === "starting") return this.state;
    if (result.kind === "fsf") {
      if (this.#state.status !== "running") this.#set({ status: "running", error: null });
    } else if (this.#state.status === "running" || this.#state.status === "checking") {
      this.#set({ status: "stopped", owned: this.#child !== null && this.#state.owned });
    }
    if (!this.#state.owned) this.#syncLog();
    return this.state;
  }

  async start({ useNpx = false }: { useNpx?: boolean } = {}): Promise<LocalState> {
    if (this.#state.status === "starting") return this.state;
    const already = await this.#opts.probe(this.origin);
    if (already.kind === "fsf") {
      this.#set({ status: "running", error: null });
      return this.state;
    }
    const { env, platform, port } = this.#opts;
    const bin = findOnPath(useNpx ? "npx" : "fsf", { env, platform });
    if (!bin) {
      if (useNpx)
        this.#set({
          status: "failed",
          via: "npx",
          error: "npx isn't on PATH, so FSF can't be run with it. Install Node.js 22 or later.",
          log: [],
        });
      else {
        const ranWithNpx = this.#launchLine().startsWith("$ npx ");
        this.#set({
          status: "missing",
          via: null,
          error:
            "`fsf` isn't installed on this computer (not found on PATH)." +
            (ranWithNpx ? " FSF Desktop ran it with npx last time." : ""),
          log: [],
        });
      }
      return this.state;
    }
    const args = useNpx ? ["-y", NPX_PACKAGE, "--port", String(port)] : ["--port", String(port)];
    mkdirSync(this.#opts.logDir, { recursive: true });
    const fd = openSync(this.logFile, "w");
    writeSync(fd, `$ ${useNpx ? "npx" : "fsf"} ${args.join(" ")}\n`);
    let child: ChildProcess;
    try {
      child = spawn(bin, args, spawnOptionsFor(platform, env, fd));
    } catch (error) {
      closeSync(fd);
      this.#set({
        status: "failed",
        via: useNpx ? "npx" : "fsf",
        error: `Couldn't start ${bin}: ${(error as Error).message}`,
        log: this.#tail(),
        logFrom: "here",
      });
      return this.state;
    }
    closeSync(fd);
    const token = ++this.#startToken;
    this.#child = child;
    child.unref();
    this.#set({
      status: "starting",
      owned: true,
      via: useNpx ? "npx" : "fsf",
      error: null,
      log: [],
      logFrom: "here",
    });
    this.#watchLog();

    child.on("error", (error) => {
      if (token !== this.#startToken) return;
      this.#child = null;
      this.#set({
        status: "failed",
        owned: false,
        error: `Couldn't start ${bin}: ${error.message}`,
        log: this.#tail(),
      });
      this.#unwatchLog();
    });
    child.on("exit", (code, signal) => {
      if (this.#child === child) this.#child = null;
      if (token !== this.#startToken) return;
      this.#unwatchLog();
      if (this.#state.status === "starting") {
        const how = code !== null ? `exited with code ${code}` : `was stopped by ${signal}`;
        this.#set({
          status: "failed",
          owned: false,
          error: `FSF ${how} before it was ready.`,
          log: this.#tail(),
        });
      } else if (this.#state.owned) {
        this.#set({ status: "stopped", owned: false, log: this.#tail() });
        void this.refresh();
      }
    });

    const timeoutMs = useNpx ? this.#opts.npxReadyTimeoutMs : this.#opts.readyTimeoutMs;
    const deadline = Date.now() + timeoutMs;
    while (token === this.#startToken && this.#status() === "starting") {
      const result = await this.#opts.probe(this.origin);
      if (token !== this.#startToken || this.#status() !== "starting") break;
      if (result.kind === "fsf") {
        this.#set({ status: "running", error: null });
        this.#syncLog();
        break;
      }
      if (Date.now() > deadline) {
        this.#kill(child);
        this.#unwatchLog();
        this.#set({
          status: "failed",
          owned: false,
          error: `FSF didn't answer on ${this.#state.display} within ${Math.round(timeoutMs / 1000)} seconds, so it was stopped.`,
          log: this.#tail(),
        });
        break;
      }
      this.#syncLog();
      await new Promise((r) => setTimeout(r, this.#opts.pollMs));
    }
    return this.state;
  }

  #kill(child: ChildProcess) {
    const pid = child.pid;
    if (!pid) return;
    if (this.#opts.platform === "win32") {
      // The whole tree: `fsf` supervises a server process. taskkill is
      // best-effort; surface spawn failures instead of swallowing them.
      const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.on("error", (error) => {
        console.error(`taskkill ${pid} failed:`, error.message);
      });
      return;
    }
    try {
      process.kill(-pid, "SIGTERM"); // detached: the child leads its own process group
    } catch {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        /* already gone */
      }
    }
  }

  /** Stop FSF, but only the process this instance started. */
  async stop(): Promise<LocalState> {
    const child = this.#child;
    if (!this.#state.owned || !child) return this.state;
    this.#startToken++;
    const exited = new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) resolve();
      else child.once("exit", () => resolve());
    });
    this.#kill(child);
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    this.#child = null;
    this.#unwatchLog();
    this.#set({ status: "stopped", owned: false, log: this.#tail() });
    await this.refresh();
    return this.state;
  }

  /** Wait until nothing FSF answers on the port; false when it still does after the timeout. */
  async #waitGone(): Promise<boolean> {
    const deadline = Date.now() + this.#opts.stopTimeoutMs;
    for (;;) {
      if ((await this.#opts.probe(this.origin)).kind !== "fsf") return true;
      if (Date.now() > deadline) return false;
      await new Promise((r) => setTimeout(r, this.#opts.pollMs));
    }
  }

  #fail(message: string): StopLocalResult {
    this.#set({ error: message });
    void this.refresh();
    return { ok: false, kind: "failed", message };
  }

  /**
   * Stop FSF on this computer, whoever started it. Started here: kill that process. Otherwise
   * ask it (POST /api/shutdown over loopback; `busy` while agents work unless `force`), or, for an
   * FSF too old to have that route, stop the verified FSF process on the port. Never a fake success.
   */
  async stopAny({ force = false }: { force?: boolean } = {}): Promise<StopLocalResult> {
    if (this.#state.owned && this.#child) {
      const st = await this.stop();
      if (st.status === "running")
        return this.#fail(`FSF still answers on ${st.display} after its process was stopped.`);
      return { ok: true };
    }
    const found = await this.#opts.probe(this.origin);
    if (found.kind !== "fsf") {
      await this.refresh();
      return { ok: true };
    }
    this.#set({ error: null });
    if (found.hello?.canShutdown) {
      let res: Response;
      try {
        res = await requestOf(this.#opts.fetchImpl, this.origin)("/api/shutdown", {
          method: "POST",
          body: { force },
        });
      } catch (error) {
        return this.#fail(
          `Couldn't ask FSF on ${this.#state.display} to stop: ${(error as Error).message}`,
        );
      }
      let answer: { error?: unknown; working?: unknown } = {};
      try {
        answer = (await res.json()) as typeof answer;
      } catch {
        /* the status says enough */
      }
      const said =
        typeof answer.error === "string" && answer.error
          ? answer.error
          : `FSF answered ${res.status}.`;
      if (res.status === 409 && typeof answer.working === "number")
        return { ok: false, kind: "busy", working: answer.working, message: said };
      if (!res.ok) return this.#fail(`FSF on ${this.#state.display} didn't stop: ${said}`);
    } else {
      const stopped = await this.#opts.stopPortOwner(this.#opts.port);
      if (!stopped.ok) return this.#fail(stopped.message);
    }
    if (!(await this.#waitGone()))
      return this.#fail(
        `FSF still answers on ${this.#state.display} ${Math.round(this.#opts.stopTimeoutMs / 1000)} seconds after it was asked to stop.`,
      );
    this.#set({ status: "stopped", owned: false, error: null });
    await this.refresh();
    return { ok: true };
  }
}
