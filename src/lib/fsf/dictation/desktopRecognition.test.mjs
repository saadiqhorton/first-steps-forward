import test from "node:test";
import assert from "node:assert/strict";
import {
  createDesktopRecognition,
  desktopRecognitionConstructor,
  downloadPercent,
  formatMegabytes,
} from "./desktopRecognition.mjs";
import { errorMessage } from "./dictation.mjs";

/** A bridge that records calls and lets the test push events as the main process would. */
function fakeBridge({ begin = { ok: true, id: 7 } } = {}) {
  const listeners = new Set();
  const calls = [];
  return {
    calls,
    emit: (event) => listeners.forEach((listener) => listener({ id: 7, ...event })),
    listenerCount: () => listeners.size,
    status: async () => ({ state: "ready", languages: ["en"], modelName: "x" }),
    onStatus: () => () => {},
    download: async () => ({ ok: true }),
    cancelDownload() {},
    async begin(lang) {
      calls.push(["begin", lang]);
      return begin;
    },
    push: (id, samples) => calls.push(["push", id, samples.length]),
    end: (id) => calls.push(["end", id]),
    abort: (id) => calls.push(["abort", id]),
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function fakeCapture({ failWith } = {}) {
  const capture = {
    started: false,
    stopped: 0,
    async start(onChunk) {
      if (failWith) throw failWith;
      capture.started = true;
      capture.onChunk = onChunk;
    },
    stop() {
      capture.stopped++;
    },
  };
  return capture;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup(options) {
  const bridge = fakeBridge(options?.bridge);
  const capture = fakeCapture(options?.capture);
  const Recognition = createDesktopRecognition(bridge, { createCapture: () => capture });
  const recognition = new Recognition();
  const events = [];
  for (const name of ["start", "audiostart", "audioend", "result", "error", "end"]) {
    recognition[`on${name}`] = (event) => events.push([name, event]);
  }
  return { bridge, capture, recognition, events, names: () => events.map(([name]) => name) };
}

test("start passes the page language, then fires start and audiostart in order", async () => {
  const { bridge, recognition, names } = setup();
  recognition.lang = "en-GB";
  recognition.start();
  await tick();
  assert.deepEqual(bridge.calls[0], ["begin", "en-GB"]);
  assert.deepEqual(names(), ["start", "audiostart"]);
});

test("audio chunks from the page's capture reach the bridge with the session id", async () => {
  const { bridge, capture, recognition } = setup();
  recognition.start();
  await tick();
  capture.onChunk(new Float32Array(1600));
  assert.deepEqual(bridge.calls.at(-1), ["push", 7, 1600]);
});

test("interim results show the partial text after finals; finals replace it", async () => {
  const { bridge, recognition, events } = setup();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.start();
  await tick();
  bridge.emit({ type: "partial", text: "Hello" });
  bridge.emit({ type: "final", text: "Hello world" });
  bridge.emit({ type: "partial", text: "How are" });
  const results = events.filter(([name]) => name === "result").map(([, event]) => event.results);
  assert.deepEqual(
    results.map((list) => Array.from(list, (r) => [r[0].transcript, r.isFinal])),
    [
      [["Hello", false]],
      [["Hello world", true]],
      [
        ["Hello world", true],
        ["How are", false],
      ],
    ],
  );
});

test("without interimResults only final results are delivered", async () => {
  const { bridge, recognition, events } = setup();
  recognition.continuous = true;
  recognition.start();
  await tick();
  bridge.emit({ type: "partial", text: "Hello" });
  assert.equal(events.filter(([name]) => name === "result").length, 0);
  bridge.emit({ type: "final", text: "Hello world" });
  assert.equal(events.filter(([name]) => name === "result").length, 1);
});

test("a final result ends a non-continuous session after the recognizer flushes", async () => {
  const { bridge, recognition, names } = setup();
  recognition.start();
  await tick();
  bridge.emit({ type: "final", text: "Done" });
  assert.deepEqual(bridge.calls.at(-1), ["end", 7]);
  bridge.emit({ type: "end" });
  assert.deepEqual(names(), ["start", "audiostart", "result", "audioend", "end"]);
});

test("stop asks the recognizer to flush, keeps listening for its last result, then ends", async () => {
  const { bridge, capture, recognition, names, events } = setup();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.start();
  await tick();
  recognition.stop();
  assert.equal(capture.stopped, 1);
  assert.deepEqual(bridge.calls.at(-1), ["end", 7]);
  assert.ok(!names().includes("end"), "end waits for the recognizer");
  bridge.emit({ type: "final", text: "Last words" });
  bridge.emit({ type: "end" });
  assert.deepEqual(names().slice(-3), ["result", "audioend", "end"]);
  assert.equal(
    events.find(([name]) => name === "result")[1].results[0][0].transcript,
    "Last words",
  );
  assert.equal(bridge.listenerCount(), 0, "the bridge subscription is released");
});

test("abort drops the session: aborted error, then end, and no more results", async () => {
  const { bridge, capture, recognition, events, names } = setup();
  recognition.continuous = true;
  recognition.start();
  await tick();
  recognition.abort();
  assert.deepEqual(bridge.calls.at(-1), ["abort", 7]);
  assert.equal(capture.stopped, 1);
  assert.deepEqual(names().slice(-3), ["error", "audioend", "end"]);
  assert.equal(events.find(([name]) => name === "error")[1].error, "aborted");
  bridge.emit({ type: "final", text: "late" });
  assert.equal(events.filter(([name]) => name === "result").length, 0);
});

test("an error from the engine is reported once, then end", async () => {
  const { bridge, recognition, events, names } = setup();
  recognition.start();
  await tick();
  bridge.emit({
    type: "error",
    code: "speech-engine-failed",
    message: "The speech engine stopped unexpectedly (exit code 139).",
  });
  const error = events.find(([name]) => name === "error")[1];
  assert.equal(error.error, "speech-engine-failed");
  assert.match(error.message, /exit code 139/);
  assert.deepEqual(names().slice(-2), ["audioend", "end"]);
  assert.equal(events.filter(([name]) => name === "error").length, 1);
});

test("begin refused (model missing): error with the code and no capture", async () => {
  const { capture, recognition, events, names } = setup({
    bridge: {
      begin: { ok: false, code: "speech-model-missing", message: "Speech model not downloaded." },
    },
  });
  recognition.start();
  await tick();
  assert.equal(capture.started, false);
  assert.deepEqual(names(), ["error", "end"]);
  assert.equal(events[0][1].error, "speech-model-missing");
});

test("capture failure maps to the Web Speech codes ADE already explains", async () => {
  for (const [name, code] of [
    ["NotAllowedError", "not-allowed"],
    ["NotFoundError", "audio-capture"],
  ]) {
    const failWith = Object.assign(new Error("x"), { name });
    const { bridge, recognition, events } = setup({ capture: { failWith } });
    recognition.start();
    await tick();
    assert.equal(events.find(([n]) => n === "error")[1].error, code);
    assert.deepEqual(bridge.calls.at(-1), ["abort", 7], "the engine session is dropped too");
  }
});

test("starting twice throws InvalidStateError, as a browser does", async () => {
  const { recognition } = setup();
  recognition.start();
  assert.throws(() => recognition.start(), { name: "InvalidStateError" });
});

test("stop before the engine answered cancels quietly and drops a session that arrives late", async () => {
  const { bridge, recognition, names } = setup();
  recognition.start();
  recognition.stop();
  await tick();
  assert.deepEqual(names(), ["end"]);
  assert.deepEqual(bridge.calls.at(-1), ["abort", 7]);
});

test("a recognizer can be started again after it ended", async () => {
  const { bridge, recognition, names } = setup();
  recognition.continuous = true;
  recognition.start();
  await tick();
  bridge.emit({ type: "end" }); // a long session ends by itself; ADE starts the next one
  recognition.start();
  await tick();
  assert.equal(names().filter((name) => name === "start").length, 2);
});

test("events from another session id are ignored", async () => {
  const { bridge, recognition, events } = setup();
  recognition.continuous = true;
  recognition.start();
  await tick();
  bridge.emit({ id: 99, type: "final", text: "not mine" });
  assert.equal(events.filter(([name]) => name === "result").length, 0);
});

test("no bridge means no desktop recognizer (browsers keep Web Speech)", () => {
  assert.equal(desktopRecognitionConstructor(undefined), undefined);
  assert.equal(typeof desktopRecognitionConstructor(fakeBridge()), "function");
});

test("desktop wording: the speech codes are honest and the mic advice has no browser settings", () => {
  assert.match(errorMessage("speech-model-missing"), /Speech model not downloaded/);
  assert.equal(
    errorMessage("speech-engine-failed", "The speech engine couldn't load: boom"),
    "The speech engine couldn't load: boom",
  );
  assert.match(errorMessage("speech-language-unsupported", "English only"), /English only/);
  assert.match(errorMessage("NotAllowedError", "", true), /system's privacy settings/);
  assert.doesNotMatch(errorMessage("NotAllowedError", "", true), /site settings/);
  // The browser wording is unchanged.
  assert.match(errorMessage("NotAllowedError"), /site settings/);
  assert.match(errorMessage("audio-capture", "", true), /No microphone found/);
});

test("sizes and progress for the download prompt", () => {
  assert.equal(formatMegabytes(72_654_256), "73 MB");
  assert.equal(formatMegabytes(5_048), "0 MB");
  assert.equal(formatMegabytes(1_500_000), "1.5 MB");
  assert.equal(downloadPercent(0, 100), 0);
  assert.equal(downloadPercent(50, 100), 50);
  assert.equal(downloadPercent(500, 100), 100);
  assert.equal(downloadPercent(5, 0), 0);
});
