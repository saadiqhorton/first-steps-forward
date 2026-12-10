// The speech model on disk and the download that puts it there. Nothing is fetched until
// `download()` is called, which the service does only after a real click in the page.
//
// States: checking -> absent | ready; absent -> downloading -> ready | error | absent (canceled);
// error -> downloading. Files arrive in `<dir>.partial`, are checked against the manifest's size
// and SHA-256 as they stream in, and only a complete, matching set is moved into place.
import { createHash } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DownloadResult, SpeechStatus } from "../../shared/speech.ts";
import { totalSize, type ModelManifest } from "./manifest.ts";

export type FetchLike = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

type State =
  | { kind: "checking" }
  | { kind: "absent" }
  | { kind: "downloading"; receivedBytes: number }
  | { kind: "error"; message: string }
  | { kind: "ready" };

export type ModelStoreOptions = {
  /** Where the checked model lives: `<userData>/speech/<id>`. */
  dir: string;
  manifest: ModelManifest;
  fetch: FetchLike;
  onChange(): void;
};

const MARKER = "ready.json";

export class ModelStore {
  readonly #opts: ModelStoreOptions;
  #state: State = { kind: "checking" };
  #job: Promise<DownloadResult> | null = null;
  #abort: AbortController | null = null;
  #lastPercent = -1;

  constructor(opts: ModelStoreOptions) {
    this.#opts = opts;
  }

  /** Work out what is already on disk. Never fetches. */
  async init(): Promise<void> {
    this.#set({ kind: (await this.#onDisk()) ? "ready" : "absent" });
  }

  status(): SpeechStatus {
    const { manifest } = this.#opts;
    const sizeBytes = totalSize(manifest);
    const modelName = manifest.name;
    switch (this.#state.kind) {
      case "checking":
        return { state: "checking" };
      case "absent":
        return { state: "absent", sizeBytes, languages: manifest.languages, modelName, license: manifest.license };
      case "downloading":
        return { state: "downloading", sizeBytes, receivedBytes: this.#state.receivedBytes, modelName };
      case "error":
        return { state: "error", message: this.#state.message, sizeBytes, modelName };
      case "ready":
        return { state: "ready", languages: manifest.languages, modelName };
    }
  }

  ready(): boolean {
    return this.#state.kind === "ready";
  }

  /** The folder to load the model from, or null when it isn't ready. */
  readyDir(): string | null {
    return this.ready() ? this.#opts.dir : null;
  }

  download(): Promise<DownloadResult> {
    if (this.#job) return this.#job;
    if (this.#state.kind === "ready") return Promise.resolve({ ok: true });
    if (this.#state.kind === "checking") return Promise.resolve({ ok: false, message: "Still checking what is on this computer. Try again in a moment." });
    this.#job = this.#run().finally(() => {
      this.#job = null;
      this.#abort = null;
    });
    return this.#job;
  }

  cancel(): void {
    this.#abort?.abort();
  }

  async #onDisk(): Promise<boolean> {
    const { dir, manifest } = this.#opts;
    const sizesMatch = async () => {
      for (const file of manifest.files) {
        const info = await stat(path.join(dir, file.name)).catch(() => null);
        if (!info?.isFile() || info.size !== file.size) return false;
      }
      return true;
    };
    if (!(await sizesMatch())) return false;
    try {
      const marker = JSON.parse(await readFile(path.join(dir, MARKER), "utf8")) as { id?: unknown };
      if (marker.id === manifest.id) return true;
    // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
    } catch {
      // No marker yet (files copied in by hand): check the hashes instead.
    }
    for (const file of manifest.files) {
      if ((await hashFile(path.join(dir, file.name))) !== file.sha256) return false;
    }
    // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
    await writeFile(path.join(dir, MARKER), JSON.stringify({ id: manifest.id })).catch(() => undefined);
    return true;
  }

  async #run(): Promise<DownloadResult> {
    const { dir, manifest } = this.#opts;
    const part = `${dir}.partial`;
    const abort = new AbortController();
    this.#abort = abort;
    const total = totalSize(manifest);
    let received = 0;
    this.#lastPercent = -1;
    this.#set({ kind: "downloading", receivedBytes: 0 });
    try {
      await rm(part, { recursive: true, force: true });
      await mkdir(part, { recursive: true });
      for (const file of manifest.files) {
        const url = new URL(file.url);
        if (url.protocol !== "https:" && !(manifest.allowHttp && url.protocol === "http:"))
          throw new Failure(`Refusing to download ${file.name} over an insecure link.`);
        const response = await this.#opts.fetch(file.url, { signal: abort.signal }).catch((cause: unknown) => {
          if (abort.signal.aborted) throw cause;
          throw new Failure(`Couldn't reach the download server (${describe(cause)}). Check your connection and try again.`);
        });
        if (!response.ok || !response.body) throw new Failure(`The download server answered ${response.status} for ${file.name}.`);
        if (response.url && !response.url.startsWith("https:") && !manifest.allowHttp)
          throw new Failure(`The download for ${file.name} was redirected to an insecure link, so it was refused.`);
        const hash = createHash("sha256");
        let size = 0;
        const handle = await open(path.join(part, file.name), "w");
        try {
          const reader = response.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > file.size) throw new Failure(`${file.name} is larger than expected, so it was refused.`);
            hash.update(value);
            await handle.write(value);
            received += value.length;
            this.#progress(received, total);
          }
        } finally {
          await handle.close();
        }
        if (size !== file.size) throw new Failure(`${file.name} came down incomplete (${size} of ${file.size} bytes). Try again.`);
        if (hash.digest("hex") !== file.sha256)
          throw new Failure(`${file.name} doesn't match what ADE Desktop expects, so it was thrown away. Try again.`);
      }
      await writeFile(path.join(part, MARKER), JSON.stringify({ id: manifest.id }));
      await rm(dir, { recursive: true, force: true });
      await rename(part, dir);
      this.#set({ kind: "ready" });
      return { ok: true };
    } catch (cause) {
      // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
      await rm(part, { recursive: true, force: true }).catch(() => undefined);
      if (abort.signal.aborted) {
        this.#set({ kind: "absent" });
        return { ok: false, message: "Download canceled." };
      }
      const message = cause instanceof Failure ? cause.message : `The download failed: ${describe(cause)}.`;
      this.#set({ kind: "error", message });
      return { ok: false, message };
    }
  }

  #progress(received: number, total: number): void {
    const percent = total > 0 ? Math.floor((received / total) * 100) : 0;
    if (percent === this.#lastPercent) return;
    this.#lastPercent = percent;
    this.#set({ kind: "downloading", receivedBytes: received });
  }

  #set(state: State): void {
    this.#state = state;
    this.#opts.onChange();
  }
}

class Failure extends Error {}

function describe(cause: unknown): string {
  if (cause instanceof Error) {
    const inner = (cause as { cause?: unknown }).cause;
    const code = inner && typeof inner === "object" && "code" in inner ? String((inner as { code: unknown }).code) : "";
    return code ? `${cause.message}: ${code}` : cause.message;
  }
  return String(cause);
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(1 << 20);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
  return hash.digest("hex");
}
