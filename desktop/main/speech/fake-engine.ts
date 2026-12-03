// A stand-in recognizer for tests (ADE_DESKTOP_E2E=1 with ADE_DESKTOP_SPEECH_ENGINE=fake).
// It really listens: it counts audible samples and reports "hello" once it has heard half a
// second of sound, and "hello world from ADE Desktop" when the person stops. Silence, or audio
// that never arrived, produces no words, so a test passes only if the page's audio got here.
import type { EngineHandlers, EngineSession, SpeechEngine } from "./broker.ts";

const AUDIBLE_RMS = 0.005;
const HEARD_SAMPLES = 8000;

export class FakeEngine implements SpeechEngine {
  readonly sessions: { samples: number; audible: number; aborted: boolean }[] = [];
  /** Make the next start() fail, as a broken native engine would. */
  failNext: string | null = null;

  async start(handlers: EngineHandlers): Promise<EngineSession> {
    if (this.failNext !== null) {
      const message = this.failNext;
      this.failNext = null;
      throw new Error(message);
    }
    const record = { samples: 0, audible: 0, aborted: false };
    this.sessions.push(record);
    let partialSent = false;
    let finished = false;
    return {
      push(samples) {
        if (finished) return;
        record.samples += samples.length;
        let sum = 0;
        for (const s of samples) sum += s * s;
        if (Math.sqrt(sum / samples.length) > AUDIBLE_RMS) record.audible += samples.length;
        if (!partialSent && record.audible >= HEARD_SAMPLES) {
          partialSent = true;
          handlers.partial("Hello");
        }
      },
      finish() {
        if (finished) return;
        finished = true;
        if (record.audible >= HEARD_SAMPLES) handlers.final("Hello world from ADE Desktop");
        handlers.done();
      },
      abort() {
        record.aborted = true;
        finished = true;
      },
    };
  }
}
