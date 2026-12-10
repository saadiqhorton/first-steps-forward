/**
 * A SpeechRecognition look-alike for ADE Desktop. Electron has no browser speech service, so the
 * desktop app offers on-device recognition as `window.adeDesktop.speech` (a "bridge"). This class
 * gives ADE's dictation the same surface it already uses with Web Speech: start(track), stop(),
 * abort(), continuous, interimResults, lang, and the onstart/onaudiostart/onresult/onerror/onend
 * handlers. Audio comes only from this page's own capture (the track ADE already opened).
 *
 * Plain JS with injected dependencies so it can be tested without a browser.
 */

export const SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 1600; // 100 ms

const WORKLET_SOURCE = `
class AdePcmCapture extends AudioWorkletProcessor {
  constructor() { super(); this.buffer = new Float32Array(${CHUNK_SAMPLES}); this.filled = 0; }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        this.buffer[this.filled++] = channel[i];
        if (this.filled === this.buffer.length) { this.port.postMessage(this.buffer.slice(0)); this.filled = 0; }
      }
    }
    return true;
  }
}
registerProcessor("ade-pcm-capture", AdePcmCapture);
`;

/**
 * Captures a microphone track as 16 kHz mono float chunks. Without a track it opens the default
 * microphone itself (and closes it again). `env` is injectable for tests.
 */
export function webAudioCapture(track, env = globalThis) {
  let context = null;
  let owned = null;
  let source = null;
  let node = null;
  let sink = null;
  return {
    async start(onChunk) {
      let audioTrack = track;
      if (!audioTrack) {
        owned = await env.navigator.mediaDevices.getUserMedia({ audio: true });
        audioTrack = owned.getAudioTracks()[0];
      }
      context = new env.AudioContext({ sampleRate: SAMPLE_RATE });
      const url = env.URL.createObjectURL(
        new env.Blob([WORKLET_SOURCE], { type: "text/javascript" }),
      );
      try {
        await context.audioWorklet.addModule(url);
      } finally {
        env.URL.revokeObjectURL(url);
      }
      source = context.createMediaStreamSource(new env.MediaStream([audioTrack]));
      node = new env.AudioWorkletNode(context, "ade-pcm-capture");
      node.port.onmessage = (event) => onChunk(event.data);
      // The worklet only runs while it is connected to the output; a silent gain keeps it
      // running without playing the microphone back.
      sink = context.createGain();
      sink.gain.value = 0;
      source.connect(node);
      node.connect(sink);
      sink.connect(context.destination);
      await context.resume();
    },
    stop() {
      try {
        if (node) node.port.onmessage = null;
        source?.disconnect();
        node?.disconnect();
        sink?.disconnect();
      } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- Already torn down
      // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
      void context?.close().catch(() => {});
      for (const t of owned?.getTracks() ?? []) t.stop();
      context = owned = source = node = sink = null;
    },
  };
}

function domError(name, message) {
  if (typeof DOMException === "function") return new DOMException(message, name);
  const error = new Error(message);
  error.name = name;
  return error;
}

function captureErrorCode(cause) {
  const name = cause && typeof cause === "object" && "name" in cause ? String(cause.name) : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "not-allowed";
  return "audio-capture";
}

function resultOf(transcript, isFinal) {
  const alternative = { transcript, confidence: isFinal ? 1 : 0 };
  return Object.assign([alternative], {
    isFinal,
    item: (index) => (index === 0 ? alternative : undefined),
  });
}

/**
 * The SpeechRecognition class backed by `bridge`. `createCapture(track)` is injectable.
 * Events: start, audiostart, result, error, audioend, end (the ones ADE listens to).
 */
export function createDesktopRecognition(
  bridge,
  { createCapture = (track) => webAudioCapture(track) } = {},
) {
  return class DesktopSpeechRecognition extends EventTarget {
    continuous = false;
    interimResults = false;
    lang = "";
    maxAlternatives = 1;
    onstart = null;
    onaudiostart = null;
    onaudioend = null;
    onresult = null;
    onerror = null;
    onend = null;

    #state = "idle"; // idle | starting | running | stopping
    #generation = 0;
    #id = 0;
    #finals = [];
    #interim = "";
    #capture = null;
    #off = null;
    #audio = false;

    start(track) {
      if (this.#state !== "idle")
        throw domError("InvalidStateError", "recognition has already started");
      this.#state = "starting";
      this.#audio = false;
      this.#finals = [];
      this.#interim = "";
      const generation = ++this.#generation;
      void this.#run(generation, track);
    }

    stop() {
      if (this.#state === "idle" || this.#state === "stopping") return;
      if (this.#state === "starting") {
        // Nothing was heard yet; it never got going.
        this.#teardown(true);
        this.#finish();
        return;
      }
      this.#state = "stopping";
      this.#capture?.stop();
      bridge.end(this.#id);
    }

    abort() {
      if (this.#state === "idle") return;
      this.#teardown(true);
      this.#fire("error", { error: "aborted", message: "" });
      this.#finish();
    }

    async #run(generation, track) {
      let begun;
      try {
        begun = await bridge.begin(this.lang || "en-US");
      } catch (cause) {
        begun = {
          ok: false,
          code: "speech-engine-failed",
          message: String(cause?.message ?? cause),
        };
      }
      if (generation !== this.#generation) {
        if (begun.ok) bridge.abort(begun.id);
        return;
      }
      if (!begun.ok) {
        this.#teardown(false);
        this.#fire("error", { error: begun.code, message: begun.message });
        this.#finish();
        return;
      }
      this.#id = begun.id;
      this.#off = bridge.onEvent((event) => this.#onBridgeEvent(generation, event));
      this.#state = "running";
      this.#fire("start");
      const capture = createCapture(track);
      this.#capture = capture;
      try {
        await capture.start((chunk) => {
          if (generation === this.#generation && this.#state === "running")
            bridge.push(this.#id, chunk);
        });
      } catch (cause) {
        if (generation !== this.#generation) return;
        this.#teardown(true);
        this.#fire("error", {
          error: captureErrorCode(cause),
          message: String(cause?.message ?? ""),
        });
        this.#finish();
        return;
      }
      if (generation !== this.#generation) {
        capture.stop();
        return;
      }
      this.#audio = true;
      this.#fire("audiostart");
    }

    #onBridgeEvent(generation, event) {
      if (generation !== this.#generation || event.id !== this.#id) return;
      if (event.type === "partial") {
        this.#interim = event.text;
        if (this.interimResults) this.#fireResult(this.#finals.length);
      } else if (event.type === "final") {
        this.#finals.push(event.text);
        this.#interim = "";
        this.#fireResult(this.#finals.length - 1);
        if (!this.continuous && this.#state === "running") this.stop();
      } else if (event.type === "error") {
        this.#teardown(false);
        this.#fire("error", { error: event.code, message: event.message });
        this.#finish();
      } else if (event.type === "end") {
        this.#teardown(false);
        this.#finish();
      }
    }

    #fireResult(resultIndex) {
      const results = this.#finals.map((text) => resultOf(text, true));
      if (this.interimResults && this.#interim) results.push(resultOf(this.#interim, false));
      this.#fire("result", { results, resultIndex });
    }

    /** Release capture and the bridge subscription; `abortBridge` also drops the engine's session. */
    #teardown(abortBridge) {
      this.#generation++;
      this.#capture?.stop();
      this.#capture = null;
      this.#off?.();
      this.#off = null;
      if (abortBridge && this.#id) bridge.abort(this.#id);
    }

    #finish() {
      const wasStarted = this.#state !== "idle";
      this.#state = "idle";
      this.#id = 0;
      if (wasStarted) {
        if (this.#audio) this.#fire("audioend");
        this.#audio = false;
        this.#fire("end");
      }
    }

    #fire(type, props = {}) {
      const event = Object.assign(new Event(type), props);
      try {
        this[`on${type}`]?.(event);
      } catch (cause) {
        console.error(cause);
      }
      this.dispatchEvent(event);
    }
  };
}

/** The recognition class for this page when ADE Desktop provides a speech bridge, else undefined. */
export function desktopRecognitionConstructor(bridge) {
  return bridge ? createDesktopRecognition(bridge) : undefined;
}

/** "73 MB": decimal megabytes, as download sites show them. */
export function formatMegabytes(bytes) {
  const mb = bytes / 1_000_000;
  return `${mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

/** 0-100 for a progress bar. */
export function downloadPercent(received, total) {
  if (!(total > 0)) return 0;
  return Math.max(0, Math.min(100, Math.floor((received / total) * 100)));
}
