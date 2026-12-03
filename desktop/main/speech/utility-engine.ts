// The real engine: sherpa-onnx's recognizer in an Electron utility process (a separate,
// sandbox-free Node process that is never given the network, a window or the page's data).
// It starts when the first dictation begins and stops after a while without one.
import type { EngineHandlers, EngineSession, SpeechEngine } from "./broker.ts";
import type { FromWorker, ToWorker } from "./worker-protocol.ts";

export type ProcessLike = {
  postMessage(message: ToWorker): void;
  on(event: "message", listener: (message: FromWorker) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  kill(): boolean;
};
export type ForkLike = () => ProcessLike;

export type UtilityEngineOptions = {
  fork: ForkLike;
  /** The folder holding the checked model, or null when it isn't there. */
  modelDir(): string | null;
  idleMs?: number;
  threads?: number;
};

type Active = { id: number; handlers: EngineHandlers };

export class UtilityEngine implements SpeechEngine {
  readonly #opts: UtilityEngineOptions;
  #proc: ProcessLike | null = null;
  #starting: Promise<ProcessLike> | null = null;
  #active: Active | null = null;
  #seq = 0;
  #idle: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: UtilityEngineOptions) {
    this.#opts = opts;
  }

  async start(handlers: EngineHandlers): Promise<EngineSession> {
    this.#clearIdle();
    const proc = await this.#process();
    const id = ++this.#seq;
    this.#active = { id, handlers };
    proc.postMessage({ t: "begin", id });
    return {
      push: (samples) => {
        if (this.#active?.id === id) proc.postMessage({ t: "audio", id, samples });
      },
      finish: () => {
        if (this.#active?.id === id) proc.postMessage({ t: "end", id });
      },
      abort: () => {
        if (this.#active?.id !== id) return;
        this.#active = null;
        proc.postMessage({ t: "abort", id });
        this.#armIdle();
      },
    };
  }

  /** Stop the process now (app quit). */
  shutdown(): void {
    this.#clearIdle();
    const proc = this.#proc;
    this.#proc = null;
    this.#starting = null;
    this.#active = null;
    proc?.kill();
  }

  #process(): Promise<ProcessLike> {
    if (this.#proc) return Promise.resolve(this.#proc);
    if (this.#starting) return this.#starting;
    const dir = this.#opts.modelDir();
    if (!dir) return Promise.reject(new Error("Speech model not downloaded."));
    const proc = this.#opts.fork();
    const ready = new Promise<ProcessLike>((resolve, reject) => {
      let settled = false;
      proc.on("message", (message) => {
        if (!settled) {
          if (message.t === "ready") {
            settled = true;
            this.#proc = proc;
            resolve(proc);
          } else if (message.t === "fatal") {
            settled = true;
            reject(new Error(`The speech engine couldn't load: ${message.message}`));
            proc.kill();
          }
          return;
        }
        this.#route(message);
      });
      proc.on("exit", (code) => {
        if (!settled) {
          settled = true;
          reject(new Error(`The speech engine stopped before it was ready (exit code ${code}).`));
        } else if (this.#proc === proc) {
          this.#proc = null;
          const active = this.#active;
          this.#active = null;
          active?.handlers.error("speech-engine-failed", `The speech engine stopped unexpectedly (exit code ${code}).`);
        }
      });
    });
    this.#starting = ready;
    ready.then(
      () => {
        this.#starting = null;
      },
      () => {
        this.#starting = null;
      },
    );
    proc.postMessage({ t: "init", dir, threads: this.#opts.threads ?? 2 });
    return ready;
  }

  #route(message: FromWorker): void {
    const active = this.#active;
    if (!active || !("id" in message) || message.id !== active.id) return;
    switch (message.t) {
      case "partial":
        return active.handlers.partial(message.text);
      case "final":
        return active.handlers.final(message.text);
      case "ended":
        this.#active = null;
        this.#armIdle();
        return active.handlers.done();
      case "error":
        this.#active = null;
        this.#armIdle();
        return active.handlers.error("speech-engine-failed", message.message);
    }
  }

  #armIdle(): void {
    this.#clearIdle();
    this.#idle = setTimeout(() => {
      if (!this.#active) this.shutdown();
    }, this.#opts.idleMs ?? 120_000);
    this.#idle.unref?.();
  }

  #clearIdle(): void {
    if (this.#idle) clearTimeout(this.#idle);
    this.#idle = null;
  }
}
