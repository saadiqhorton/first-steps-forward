// Dictation sessions between server views and the recognizer. It owns the rules: one
// session at a time, English-only model, the model must be on disk, a session ends by
// itself after a time limit, and a view only reaches its own session. It knows nothing
// about Electron; the IPC layer (service.ts) checks who is asking before calling in.
import {
  MAX_SESSION_SAMPLES,
  isChunk,
  isLang,
  isSessionId,
  languageSupported,
  type BeginResult,
  type SpeechErrorCode,
  type SpeechEvent,
} from "../../shared/speech.ts";

export type EngineHandlers = {
  partial(text: string): void;
  final(text: string): void;
  /** The recognizer flushed its last result after `finish()`. */
  done(): void;
  error(code: SpeechErrorCode, message: string): void;
};
export type EngineSession = { push(samples: Float32Array): void; finish(): void; abort(): void };
export interface SpeechEngine {
  start(handlers: EngineHandlers): Promise<EngineSession>;
}

export type BrokerOptions = {
  engine: SpeechEngine;
  /** The model is on disk and checked. */
  modelReady(): boolean;
  languages: readonly string[];
  /** Where events go: `sender` is the view's webContents id. */
  emit(sender: number, event: SpeechEvent): void;
  maxSessionSamples?: number;
};

type NoId<T> = T extends unknown ? Omit<T, "id"> : never;
type Session = { id: number; sender: number; engine: EngineSession | null; samples: number; closed: boolean };

export class SpeechBroker {
  readonly #opts: BrokerOptions;
  #seq = 0;
  #active: Session | null = null;

  constructor(opts: BrokerOptions) {
    this.#opts = opts;
  }

  async begin(sender: number, lang: unknown): Promise<BeginResult> {
    if (!isLang(lang)) return refuse("speech-language-unsupported", "That language isn't one ADE Desktop can dictate in.");
    if (!languageSupported(lang, this.#opts.languages))
      return refuse(
        "speech-language-unsupported",
        `ADE Desktop's speech model understands ${this.#opts.languages.join(", ")} only, and this page asked for ${lang}.`,
      );
    if (!this.#opts.modelReady()) return refuse("speech-model-missing", "Speech model not downloaded.");
    const previous = this.#active;
    if (previous && previous.sender !== sender)
      return refuse("speech-busy", "Another ADE view is already dictating. Stop it first.");
    if (previous) this.#close(previous, true);

    const session: Session = { id: ++this.#seq, sender, engine: null, samples: 0, closed: false };
    this.#active = session;
    const emit = (event: NoId<SpeechEvent>) => {
      if (!session.closed) this.#opts.emit(sender, { id: session.id, ...event } as SpeechEvent);
    };
    try {
      session.engine = await this.#opts.engine.start({
        partial: (text) => emit({ type: "partial", text }),
        final: (text) => emit({ type: "final", text }),
        done: () => {
          emit({ type: "end" });
          this.#close(session, false);
        },
        error: (code, message) => {
          emit({ type: "error", code, message });
          this.#close(session, true);
        },
      });
    } catch (cause) {
      this.#close(session, false);
      return refuse("speech-engine-failed", cause instanceof Error ? cause.message : String(cause));
    }
    if (session.closed) {
      // Aborted while the engine was starting.
      session.engine.abort();
      return refuse("speech-engine-failed", "Dictation was canceled before it started.");
    }
    return { ok: true, id: session.id };
  }

  audio(sender: number, id: unknown, samples: unknown): void {
    const session = this.#own(sender, id);
    if (!session?.engine || !isChunk(samples)) return;
    session.samples += samples.length;
    if (session.samples > (this.#opts.maxSessionSamples ?? MAX_SESSION_SAMPLES)) {
      // A long session ends like a browser's does: ADE's dictation starts the next one.
      this.end(sender, id);
      return;
    }
    session.engine.push(samples);
  }

  /** The person stopped: let the recognizer flush; it answers with the last result and `end`. */
  end(sender: number, id: unknown): void {
    const session = this.#own(sender, id);
    if (!session?.engine) return;
    session.engine.finish();
  }

  abort(sender: number, id: unknown): void {
    const session = this.#own(sender, id);
    if (session) this.#close(session, true);
  }

  /** A view went away or navigated: its session cannot continue. */
  dropSender(sender: number): void {
    if (this.#active?.sender === sender) this.#close(this.#active, true);
  }

  get busy(): boolean {
    return this.#active !== null;
  }

  #own(sender: number, id: unknown): Session | null {
    const session = this.#active;
    return session && isSessionId(id) && session.id === id && session.sender === sender && !session.closed ? session : null;
  }

  #close(session: Session, abortEngine: boolean): void {
    if (session.closed) return;
    session.closed = true;
    if (abortEngine) session.engine?.abort();
    if (this.#active === session) this.#active = null;
  }
}

function refuse(code: SpeechErrorCode, message: string): BeginResult {
  return { ok: false, code, message };
}
