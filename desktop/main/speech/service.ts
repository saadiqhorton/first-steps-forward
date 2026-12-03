// Wires speech into the app: the model store, the engine, the broker and the IPC layer.
// Server views are attached with `attach()`; everything else in the app never sees it.
import { app, ipcMain, net, utilityProcess, type WebContents } from "electron";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { SpeechBroker, type SpeechEngine } from "./broker.ts";
import { FakeEngine } from "./fake-engine.ts";
import { SpeechIpc } from "./ipc.ts";
import { DEFAULT_MANIFEST, parseManifest, type ModelManifest } from "./manifest.ts";
import { ModelStore } from "./model-store.ts";
import { UtilityEngine, type ProcessLike } from "./utility-engine.ts";

export type SpeechServiceOptions = {
  userData: string;
  /** The built worker file (out/main/speech-worker.js). */
  workerPath: string;
  e2e: boolean;
};

/** Why the native engine can't run here, or null. */
export function nativeProblem(): string | null {
  const platform = process.platform === "win32" ? "win" : process.platform;
  const name = `sherpa-onnx-${platform}-${process.arch}`;
  try {
    createRequire(import.meta.url).resolve(`${name}/sherpa-onnx.node`);
    return null;
  } catch {
    return `Dictation isn't available in this build of ADE Desktop: its speech engine for ${platform} ${process.arch} is missing.`;
  }
}

/** Folder holding the native library, outside the app archive (a .node file can't load from inside it). */
function nativeDir(): string | undefined {
  const platform = process.platform === "win32" ? "win" : process.platform;
  try {
    const file = createRequire(import.meta.url).resolve(`sherpa-onnx-${platform}-${process.arch}/sherpa-onnx.node`);
    return path.dirname(file).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  } catch {
    return undefined;
  }
}

export class SpeechService {
  readonly ipc: SpeechIpc;
  readonly store: ModelStore;
  readonly broker: SpeechBroker;
  readonly fake: FakeEngine | null;
  readonly #engine: SpeechEngine & { shutdown?(): void };

  constructor(opts: SpeechServiceOptions) {
    let manifest: ModelManifest = DEFAULT_MANIFEST;
    // E2E only: a tiny model served by a test server, so the download runs without the network.
    const manifestFile = opts.e2e ? process.env["ADE_DESKTOP_SPEECH_MANIFEST"] : undefined;
    if (manifestFile) manifest = parseManifest(JSON.parse(readFileSync(manifestFile, "utf8")));
    const useFake = opts.e2e && process.env["ADE_DESKTOP_SPEECH_ENGINE"] === "fake";
    this.fake = useFake ? new FakeEngine() : null;

    this.store = new ModelStore({
      dir: path.join(opts.userData, "speech", manifest.id),
      manifest,
      // Chromium's network stack: the system proxy and certificate store apply.
      fetch: (url, init) => net.fetch(url, { signal: init.signal }),
      onChange: () => this.ipc?.broadcastStatus(),
    });
    const lib = nativeDir();
    this.#engine =
      this.fake ??
      new UtilityEngine({
        modelDir: () => this.store.readyDir(),
        fork: () => forkWorker(opts.workerPath, lib),
      });
    this.broker = new SpeechBroker({
      engine: this.#engine,
      modelReady: () => this.store.ready(),
      languages: manifest.languages,
      emit: (sender, event) => this.ipc.sendEvent(sender, event),
    });
    this.ipc = new SpeechIpc({
      ipc: ipcMain as unknown as ConstructorParameters<typeof SpeechIpc>[0]["ipc"],
      broker: this.broker,
      store: this.store,
      unavailable: useFake ? null : nativeProblem(),
    });
    void this.store.init();
    app.on("will-quit", () => this.#engine.shutdown?.());
  }

  /** A server view may use speech while its main frame is on `origin`. */
  attach(contents: WebContents, origin: string): void {
    const id = contents.id;
    this.ipc.register(id, {
      origin,
      send: (channel, payload) => {
        if (!contents.isDestroyed()) contents.send(channel, payload);
      },
    });
    contents.on("did-start-navigation", (event) => {
      if (event.isMainFrame && !event.isSameDocument) this.ipc.navigated(id);
    });
    contents.once("destroyed", () => this.ipc.unregister(id));
  }

  /** The view was hidden: its dictation session ends, so a hidden page can't hold the microphone or the engine. */
  hidden(contents: WebContents): void {
    if (!contents.isDestroyed()) this.ipc.navigated(contents.id);
  }
}

function forkWorker(workerPath: string, lib: string | undefined): ProcessLike {
  const env: Record<string, string> = {};
  for (const key of ["PATH", "SystemRoot", "TMPDIR", "TMP", "TEMP", "HOME", "USERPROFILE"]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  if (lib && existsSync(lib)) {
    if (process.platform === "linux") env["LD_LIBRARY_PATH"] = lib;
    if (process.platform === "darwin") env["DYLD_LIBRARY_PATH"] = lib;
  }
  const child = utilityProcess.fork(workerPath, [], { serviceName: "ADE speech", stdio: "pipe", env });
  let tail = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    tail = (tail + chunk.toString()).slice(-2000);
  });
  child.once("exit", (code) => {
    if (code !== 0 && tail) console.error(`ade speech worker exited ${code}: ${tail.trim()}`);
  });
  child.stdout?.on("data", () => undefined);
  return child as unknown as ProcessLike;
}
