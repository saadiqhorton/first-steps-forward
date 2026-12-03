export const SAMPLE_RATE: number;

export type DesktopSpeechStatus =
  | { state: "checking" }
  | { state: "unavailable"; message: string }
  | { state: "absent"; sizeBytes: number; languages: string[]; modelName: string; license: string }
  | { state: "downloading"; sizeBytes: number; receivedBytes: number; modelName: string }
  | { state: "error"; message: string; sizeBytes: number; modelName: string }
  | { state: "ready"; languages: string[]; modelName: string };

export type DesktopSpeechEvent =
  | { id: number; type: "partial"; text: string }
  | { id: number; type: "final"; text: string }
  | { id: number; type: "end" }
  | { id: number; type: "error"; code: string; message: string };

/** `window.adeDesktop.speech`, provided by ADE Desktop's server-view preload. */
export type DesktopSpeechBridge = {
  status(): Promise<DesktopSpeechStatus>;
  onStatus(listener: (status: DesktopSpeechStatus) => void): () => void;
  download(): Promise<{ ok: true } | { ok: false; message: string }>;
  cancelDownload(): void;
  begin(
    lang: string,
  ): Promise<{ ok: true; id: number } | { ok: false; code: string; message: string }>;
  push(id: number, samples: Float32Array): void;
  end(id: number): void;
  abort(id: number): void;
  onEvent(listener: (event: DesktopSpeechEvent) => void): () => void;
};

export type DesktopCapture = {
  start(onChunk: (samples: Float32Array) => void): Promise<void>;
  stop(): void;
};

export function webAudioCapture(track?: MediaStreamTrack, env?: unknown): DesktopCapture;

export function createDesktopRecognition(
  bridge: DesktopSpeechBridge,
  options?: { createCapture?: (track?: MediaStreamTrack) => DesktopCapture },
): new () => {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onaudiostart: (() => void) | null;
  onaudioend: (() => void) | null;
  onresult:
    | ((event: {
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
        resultIndex: number;
      }) => void)
    | null;
  onerror: ((event: { error: string; message: string }) => void) | null;
  onend: (() => void) | null;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
};

export function desktopRecognitionConstructor(
  bridge: DesktopSpeechBridge | undefined,
): ReturnType<typeof createDesktopRecognition> | undefined;

export function formatMegabytes(bytes: number): string;
export function downloadPercent(received: number, total: number): number;
