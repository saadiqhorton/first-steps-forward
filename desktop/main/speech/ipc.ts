// The IPC half of speech: who may call, and what each call does. A call is honored only from
// the MAIN frame of a server view that was registered here, while that frame is still on the
// origin the server was added with. The shell renderer, other windows and subframes are never
// registered, so they cannot reach it. Every payload is validated again by the broker.
import { SPEECH_CH, isSessionId, type DownloadResult, type SpeechStatus } from "../../shared/speech.ts";
import type { SpeechBroker } from "./broker.ts";
import type { ModelStore } from "./model-store.ts";
import type { SpeechEvent } from "../../shared/speech.ts";

export type FrameEvent = { sender: { id: number }; senderFrame?: { url: string; parent: unknown } | null };
export type IpcLike = {
  handle(channel: string, listener: (event: FrameEvent, ...args: unknown[]) => unknown): void;
  on(channel: string, listener: (event: FrameEvent, ...args: unknown[]) => void): void;
};

export type Registered = { origin: string; send(channel: string, payload: unknown): void };

export type SpeechIpcOptions = {
  ipc: IpcLike;
  broker: SpeechBroker;
  store: ModelStore;
  /** A reason the engine can't run on this computer, or null. */
  unavailable: string | null;
};

export class SpeechIpc {
  readonly #views = new Map<number, Registered>();
  readonly #opts: SpeechIpcOptions;

  constructor(opts: SpeechIpcOptions) {
    this.#opts = opts;
    const { ipc, broker, store } = opts;
    ipc.handle(SPEECH_CH.status, (event) => {
      this.#require(event);
      return this.status();
    });
    ipc.handle(SPEECH_CH.download, async (event): Promise<DownloadResult> => {
      this.#require(event);
      if (opts.unavailable) return { ok: false, message: opts.unavailable };
      return store.download();
    });
    ipc.on(SPEECH_CH.cancelDownload, (event) => {
      if (this.#check(event)) store.cancel();
    });
    ipc.handle(SPEECH_CH.begin, async (event, lang) => {
      this.#require(event);
      if (opts.unavailable) return { ok: false, code: "speech-engine-failed", message: opts.unavailable };
      return broker.begin(event.sender.id, lang);
    });
    ipc.on(SPEECH_CH.audio, (event, id, samples) => {
      if (this.#check(event)) broker.audio(event.sender.id, id, samples);
    });
    ipc.on(SPEECH_CH.end, (event, id) => {
      if (this.#check(event) && isSessionId(id)) broker.end(event.sender.id, id);
    });
    ipc.on(SPEECH_CH.abort, (event, id) => {
      if (this.#check(event) && isSessionId(id)) broker.abort(event.sender.id, id);
    });
  }

  status(): SpeechStatus {
    return this.#opts.unavailable ? { state: "unavailable", message: this.#opts.unavailable } : this.#opts.store.status();
  }

  register(id: number, view: Registered): void {
    this.#views.set(id, view);
  }

  unregister(id: number): void {
    this.#views.delete(id);
    this.#opts.broker.dropSender(id);
  }

  /** The view's main frame navigated: a running session belonged to the old page. */
  navigated(id: number): void {
    this.#opts.broker.dropSender(id);
  }

  broadcastStatus(): void {
    const status = this.status();
    for (const view of this.#views.values()) view.send(SPEECH_CH.statusChanged, status);
  }

  sendEvent(sender: number, event: SpeechEvent): void {
    this.#views.get(sender)?.send(SPEECH_CH.event, event);
  }

  #check(event: FrameEvent): boolean {
    const view = this.#views.get(event.sender.id);
    const frame = event.senderFrame;
    if (!view || !frame || frame.parent !== null) return false;
    try {
      return new URL(frame.url).origin === view.origin;
    } catch {
      return false;
    }
  }

  #require(event: FrameEvent): void {
    if (!this.#check(event)) throw new Error("speech is not available to this page");
  }
}
