// The object a server view's page gets as `window.adeDesktop.speech`. It is built over a
// minimal ipcRenderer, checks every argument before it leaves the page, and exposes no
// generic channel: only the nine calls in SpeechBridge. The preload is the thin shell around it.
import {
  SPEECH_CH,
  isChunk,
  isLang,
  isSessionId,
  type BeginResult,
  type DownloadResult,
  type SpeechBridge,
  type SpeechEvent,
  type SpeechStatus,
} from "./speech.ts";

export type RendererIpc = {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  send(channel: string, ...args: unknown[]): void;
  on(channel: string, listener: (event: unknown, payload: unknown) => void): unknown;
  removeListener(channel: string, listener: (event: unknown, payload: unknown) => void): unknown;
};

const FAILED_BEGIN: BeginResult = {
  ok: false,
  code: "speech-engine-failed",
  message: "ADE Desktop's speech engine didn't answer.",
};

export function createSpeechBridge(ipc: RendererIpc, userActivated: () => boolean): SpeechBridge {
  const subscribe = <T>(channel: string, listener: (payload: T) => void) => {
    if (typeof listener !== "function") return () => undefined;
    const wrapped = (_event: unknown, payload: unknown) => {
      try {
        listener(payload as T);
      } catch (cause) {
        // A page's own listener failing must not break delivery to the rest.
        console.error(cause);
      }
    };
    ipc.on(channel, wrapped);
    return () => {
      ipc.removeListener(channel, wrapped);
    };
  };
  return {
    status: () => ipc.invoke(SPEECH_CH.status) as Promise<SpeechStatus>,
    onStatus: (listener) => subscribe<SpeechStatus>(SPEECH_CH.statusChanged, listener),
    async download(): Promise<DownloadResult> {
      // Only a real click or key press on the page can start a download: the page can't
      // fake user activation, so a script alone can't make this computer fetch 73 MB.
      if (!userActivated()) return { ok: false, message: "Click the Download button to start the download." };
      return (await ipc.invoke(SPEECH_CH.download)) as DownloadResult;
    },
    cancelDownload: () => ipc.send(SPEECH_CH.cancelDownload),
    async begin(lang): Promise<BeginResult> {
      if (!isLang(lang)) return { ok: false, code: "speech-language-unsupported", message: "That language isn't one ADE Desktop can dictate in." };
      try {
        return (await ipc.invoke(SPEECH_CH.begin, lang)) as BeginResult;
      } catch {
        return FAILED_BEGIN;
      }
    },
    push(id, samples) {
      // A fresh copy: the page keeps the buffer it handed in and could mutate it while it is in flight.
      if (isSessionId(id) && isChunk(samples)) ipc.send(SPEECH_CH.audio, id, new Float32Array(samples));
    },
    end(id) {
      if (isSessionId(id)) ipc.send(SPEECH_CH.end, id);
    },
    abort(id) {
      if (isSessionId(id)) ipc.send(SPEECH_CH.abort, id);
    },
    onEvent: (listener) => subscribe<SpeechEvent>(SPEECH_CH.event, listener),
  };
}
