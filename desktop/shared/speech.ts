// Speech to text for ADE's dictation: the one API a server view's preload exposes, its IPC
// channels and payload validators. Audio flows page -> preload -> main -> a utility process
// that runs the recognizer on this computer; nothing here touches the network.

export const SPEECH_CH = {
  status: "speech:status",
  statusChanged: "speech:status-changed",
  download: "speech:download",
  cancelDownload: "speech:cancel-download",
  begin: "speech:begin",
  audio: "speech:audio",
  end: "speech:end",
  abort: "speech:abort",
  event: "speech:event",
} as const;

/** The recognizer takes 16 kHz mono float samples; the page resamples before sending. */
export const SPEECH_SAMPLE_RATE = 16_000;
/** One IPC message carries at most one second of audio. */
export const MAX_CHUNK_SAMPLES = SPEECH_SAMPLE_RATE;
/** A session ends by itself after this much audio; ADE's dictation then starts the next one. */
export const MAX_SESSION_SAMPLES = SPEECH_SAMPLE_RATE * 60 * 30;

export type SpeechStatus =
  /** Looking at what is on disk. */
  | { state: "checking" }
  /** This build or computer has no speech engine. Nothing can be downloaded to fix it. */
  | { state: "unavailable"; message: string }
  /** The model is not on this computer. Downloading needs the person's go-ahead. */
  | { state: "absent"; sizeBytes: number; languages: string[]; modelName: string; license: string }
  | { state: "downloading"; sizeBytes: number; receivedBytes: number; modelName: string }
  | { state: "error"; message: string; sizeBytes: number; modelName: string }
  | { state: "ready"; languages: string[]; modelName: string };

/** Codes ADE's dictation maps to messages (`speech-*`), plus the Web Speech ones it already knows. */
export type SpeechErrorCode =
  | "speech-model-missing"
  | "speech-engine-failed"
  | "speech-language-unsupported"
  | "speech-busy"
  | "audio-capture";

export type SpeechEvent =
  | { id: number; type: "partial"; text: string }
  | { id: number; type: "final"; text: string }
  | { id: number; type: "end" }
  | { id: number; type: "error"; code: SpeechErrorCode; message: string };

export type BeginResult = { ok: true; id: number } | { ok: false; code: SpeechErrorCode; message: string };
export type DownloadResult = { ok: true } | { ok: false; message: string };

/** What a server view's page sees as `window.adeDesktop.speech`. */
export type SpeechBridge = {
  status(): Promise<SpeechStatus>;
  onStatus(listener: (status: SpeechStatus) => void): () => void;
  /** Starts the model download. Needs a real click on the page just before (user activation). */
  download(): Promise<DownloadResult>;
  cancelDownload(): void;
  begin(lang: string): Promise<BeginResult>;
  push(id: number, samples: Float32Array): void;
  end(id: number): void;
  abort(id: number): void;
  onEvent(listener: (event: SpeechEvent) => void): () => void;
};

export function isLang(value: unknown): value is string {
  return typeof value === "string" && value.length <= 35 && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(value);
}

export function isSessionId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isChunk(value: unknown): value is Float32Array {
  return value instanceof Float32Array && value.length > 0 && value.length <= MAX_CHUNK_SAMPLES;
}

/** Language tags the model understands: the primary subtag of `lang` against `supported`. */
export function languageSupported(lang: string, supported: readonly string[]): boolean {
  const primary = lang.split("-")[0]?.toLowerCase() ?? "";
  return supported.includes(primary);
}
