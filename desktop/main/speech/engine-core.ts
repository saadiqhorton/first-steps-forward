// The recognition loop for one dictation session, over the parts of sherpa-onnx's
// OnlineRecognizer it needs. The utility process wires the real one in; tests pass a fake.
import { SPEECH_SAMPLE_RATE } from "../../shared/speech.ts";
import { formatTranscript } from "./text.ts";

export type OnlineStreamLike = {
  acceptWaveform(input: { sampleRate: number; samples: Float32Array }): void;
  inputFinished(): void;
};
export type OnlineRecognizerLike = {
  createStream(): OnlineStreamLike;
  isReady(stream: OnlineStreamLike): boolean;
  decode(stream: OnlineStreamLike): void;
  isEndpoint(stream: OnlineStreamLike): boolean;
  reset(stream: OnlineStreamLike): void;
  getResult(stream: OnlineStreamLike): { text: string };
};
export type RunSink = { partial(text: string): void; final(text: string): void };

/** Silence appended when the person stops, so the last word is flushed out of the model. */
const TAIL_SAMPLES = Math.floor(SPEECH_SAMPLE_RATE * 0.5);

export class RecognitionRun {
  readonly #recognizer: OnlineRecognizerLike;
  readonly #sink: RunSink;
  readonly #stream: OnlineStreamLike;
  #lastPartial = "";
  #closed = false;

  constructor(recognizer: OnlineRecognizerLike, sink: RunSink) {
    this.#recognizer = recognizer;
    this.#sink = sink;
    this.#stream = recognizer.createStream();
  }

  push(samples: Float32Array): void {
    if (this.#closed) return;
    this.#stream.acceptWaveform({ sampleRate: SPEECH_SAMPLE_RATE, samples });
    this.#decode();
    const text = formatTranscript(this.#recognizer.getResult(this.#stream).text);
    if (this.#recognizer.isEndpoint(this.#stream)) {
      if (text) this.#sink.final(text);
      this.#recognizer.reset(this.#stream);
      this.#lastPartial = "";
    } else if (text && text !== this.#lastPartial) {
      this.#lastPartial = text;
      this.#sink.partial(text);
    }
  }

  /** The person stopped: flush what the model still holds as a last final result. */
  finish(): void {
    if (this.#closed) return;
    this.#stream.acceptWaveform({ sampleRate: SPEECH_SAMPLE_RATE, samples: new Float32Array(TAIL_SAMPLES) });
    this.#stream.inputFinished();
    this.#decode();
    const text = formatTranscript(this.#recognizer.getResult(this.#stream).text);
    this.#closed = true;
    if (text) this.#sink.final(text);
  }

  abort(): void {
    this.#closed = true;
  }

  #decode(): void {
    while (this.#recognizer.isReady(this.#stream)) this.#recognizer.decode(this.#stream);
  }
}
