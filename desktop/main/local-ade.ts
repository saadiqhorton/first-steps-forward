// ADE on this computer. If something ADE already answers on the local port, connect to
// it instead of starting a second one. Otherwise find `ade` on PATH and spawn it with an
// argv array (no shell); `npx -y @dezignerdrugz/ade` only when the user confirmed it.
// Only a process this instance started can be stopped from here. On quit it is left
// running, since an agent may be mid-turn: it is detached and writes to a log file
// rather than to a pipe that would break when the app exits.
import { spawn } from "cross-spawn";
import type { ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import type { LocalState } from "../shared/types.ts";
import { findOnPath } from "./find-bin.ts";
import { probeAde, type ProbeResult } from "./probe.ts";

export const NPX_PACKAGE = "@dezignerdrugz/ade";

export type LocalAdeOptions = {
  port: number;
  logDir: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  probe?: (origin: string) => Promise<ProbeResult>;
  onChange?: (state: LocalState) => void;
  readyTimeoutMs?: number;
  npxReadyTimeoutMs?: number;
  pollMs?: number;
};

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");

export class LocalAde {
  readonly origin: string;
  readonly logFile: string;
  #opts: Required<Omit<LocalAdeOptions, "onChange">> & Pick<LocalAdeOptions, "onChange">;
  #state: LocalState;
  #child: ChildProcess | null = null;
  #startToken = 0;

  constructor(opts: LocalAdeOptions) {
    this.#opts = {
      env: process.env,
      platform: process.platform,
      probe: (origin) => probeAde(origin, { timeoutMs: 1200 }),
      readyTimeoutMs: 60_000,
      npxReadyTimeoutMs: 180_000,
      pollMs: 400,
      ...opts,
    };
    this.origin = `http://127.0.0.1:${opts.port}`;
    this.logFile = path.join(opts.logDir, "local-ade.log");
    this.#state = {
      port: opts.port,
      display: `localhost:${opts.port}`,
      status: "checking",
      owned: false,
      via: null,
      log: [],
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

  #tail(lines = 12): string[] {
    try {
      const text = readFileSync(this.logFile, "utf8").replace(ANSI, "");
      return text
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter(Boolean)
        .slice(-lines);
    } catch {
      return [];
    }
  }

  /** Re-check whether ADE answers on the local port. Leaves a start in progress alone. */
  async refresh(): Promise<LocalState> {
    if (this.#state.status === "starting") return this.state;
    const result = await this.#opts.probe(this.origin);
    if (this.#status() === "starting") return this.state;
    if (result.kind === "ade") {
      if (this.#state.status !== "running") this.#set({ status: "running", error: null });
    } else if (this.#state.status === "running" || this.#state.status === "checking") {
      this.#set({ status: "stopped", owned: this.#child !== null && this.#state.owned });
    }
    return this.state;
  }

  async start({ useNpx = false }: { useNpx?: boolean } = {}): Promise<LocalState> {
    if (this.#state.status === "starting") return this.state;
    const already = await this.#opts.probe(this.origin);
    if (already.kind === "ade") {
      this.#set({ status: "running", error: null });
      return this.state;
    }
    const { env, platform, port } = this.#opts;
    const bin = findOnPath(useNpx ? "npx" : "ade", { env, platform });
    if (!bin) {
      if (useNpx)
        this.#set({ status: "failed", via: "npx", error: "npx isn't on PATH, so ADE can't be run with it. Install Node.js 22 or later.", log: [] });
      else this.#set({ status: "missing", via: null, error: "`ade` isn't installed on this computer (not found on PATH).", log: [] });
      return this.state;
    }
    const args = useNpx ? ["-y", NPX_PACKAGE, "--port", String(port)] : ["--port", String(port)];
    mkdirSync(this.#opts.logDir, { recursive: true });
    const fd = openSync(this.logFile, "w");
    let child: ChildProcess;
    try {
      child = spawn(bin, args, {
        env,
        detached: true,
        windowsHide: true,
        stdio: ["ignore", fd, fd],
      });
    } catch (error) {
      closeSync(fd);
      this.#set({ status: "failed", via: useNpx ? "npx" : "ade", error: `Couldn't start ${bin}: ${(error as Error).message}`, log: [] });
      return this.state;
    }
    closeSync(fd);
    const token = ++this.#startToken;
    this.#child = child;
    child.unref();
    this.#set({ status: "starting", owned: true, via: useNpx ? "npx" : "ade", error: null, log: [] });

    child.on("error", (error) => {
      if (token !== this.#startToken) return;
      this.#child = null;
      this.#set({ status: "failed", owned: false, error: `Couldn't start ${bin}: ${error.message}`, log: this.#tail() });
    });
    child.on("exit", (code, signal) => {
      if (this.#child === child) this.#child = null;
      if (token !== this.#startToken) return;
      if (this.#state.status === "starting") {
        const how = code !== null ? `exited with code ${code}` : `was stopped by ${signal}`;
        this.#set({ status: "failed", owned: false, error: `ADE ${how} before it was ready.`, log: this.#tail() });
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
      if (result.kind === "ade") {
        this.#set({ status: "running", error: null, log: this.#tail() });
        break;
      }
      if (Date.now() > deadline) {
        this.#kill(child);
        this.#set({
          status: "failed",
          owned: false,
          error: `ADE didn't answer on ${this.#state.display} within ${Math.round(timeoutMs / 1000)} seconds, so it was stopped.`,
          log: this.#tail(),
        });
        break;
      }
      this.#set({ log: this.#tail() });
      await new Promise((r) => setTimeout(r, this.#opts.pollMs));
    }
    return this.state;
  }

  #kill(child: ChildProcess) {
    const pid = child.pid;
    if (!pid) return;
    if (this.#opts.platform === "win32") {
      // The whole tree: `ade` supervises a server process.
      spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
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

  /** Stop ADE, but only the process this instance started. */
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
    this.#set({ status: "stopped", owned: false, log: this.#tail() });
    await this.refresh();
    return this.state;
  }
}
