// Dictation sessions: rules in the broker, the recognition loop, the utility-process engine, the
// IPC sender checks and the page-side bridge. All with fakes; no Electron, no model, no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPEECH_CH, MAX_CHUNK_SAMPLES, type SpeechEvent } from "../shared/speech.ts";
import { createSpeechBridge, type RendererIpc } from "../shared/speech-bridge.ts";
import { SpeechBroker, type EngineHandlers, type EngineSession, type SpeechEngine } from "../main/speech/broker.ts";
import { RecognitionRun, type OnlineRecognizerLike, type OnlineStreamLike } from "../main/speech/engine-core.ts";
import { FakeEngine } from "../main/speech/fake-engine.ts";
import { SpeechIpc, type FrameEvent } from "../main/speech/ipc.ts";
import { formatTranscript } from "../main/speech/text.ts";
import { UtilityEngine, type ProcessLike } from "../main/speech/utility-engine.ts";
import type { FromWorker, ToWorker } from "../main/speech/worker-protocol.ts";

const loud = (n = 1600) => new Float32Array(n).fill(0.2);

function broker(engine: SpeechEngine = new FakeEngine(), over: { ready?: boolean; max?: number } = {}) {
  const events: [number, SpeechEvent][] = [];
  const b = new SpeechBroker({
    engine,
    modelReady: () => over.ready ?? true,
    languages: ["en"],
    emit: (sender, event) => events.push([sender, event]),
    ...(over.max ? { maxSessionSamples: over.max } : {}),
  });
  return { b, events, types: () => events.map(([, e]) => e.type) };
}

test("begin: the model must be downloaded first, and the message says so", async () => {
  const { b } = broker(new FakeEngine(), { ready: false });
  const result = await b.begin(1, "en-US");
  assert.deepEqual(result, { ok: false, code: "speech-model-missing", message: "Speech model not downloaded." });
});

test("begin: the page's language is honored; other languages get an honest error", async () => {
  const { b } = broker();
  assert.equal((await b.begin(1, "en-GB")).ok, true);
  b.abort(1, 1);
  const fr = await b.begin(1, "fr-FR");
  assert.equal(fr.ok, false);
  assert.equal(!fr.ok && fr.code, "speech-language-unsupported");
  assert.match(!fr.ok ? fr.message : "", /understands en only.*fr-FR/);
  for (const junk of [undefined, 5, "", "en US", "x".repeat(40), "<script>"]) {
    assert.equal((await b.begin(1, junk)).ok, false, String(junk));
  }
});

test("a full session: audio in, partial then final out, end last, and the session is gone after", async () => {
  const { b, events, types } = broker();
  const begun = await b.begin(4, "en-US");
  assert.ok(begun.ok);
  const id = begun.ok ? begun.id : 0;
  for (let i = 0; i < 6; i++) b.audio(4, id, loud());
  b.end(4, id);
  assert.deepEqual(types(), ["partial", "final", "end"]);
  assert.deepEqual(events.map(([sender]) => sender), [4, 4, 4]);
  assert.equal(events[1]![1].type === "final" && events[1]![1].text, "Hello world from ADE Desktop");
  assert.equal(b.busy, false);
  b.audio(4, id, loud()); // after the end: ignored
  assert.equal(events.length, 3);
});

test("silence produces no words: a pass needs real audio from the page", async () => {
  const { b, types } = broker();
  const begun = await b.begin(1, "en-US");
  const id = begun.ok ? begun.id : 0;
  for (let i = 0; i < 6; i++) b.audio(1, id, new Float32Array(1600));
  b.end(1, id);
  assert.deepEqual(types(), ["end"]);
});

test("one session at a time; another view is told it is busy, the same view replaces its own", async () => {
  const { b } = broker();
  assert.equal((await b.begin(1, "en-US")).ok, true);
  const busy = await b.begin(2, "en-US");
  assert.equal(!busy.ok && busy.code, "speech-busy");
  const again = await b.begin(1, "en-US");
  assert.equal(again.ok, true);
});

test("a view cannot touch another view's session, or one with a wrong id", async () => {
  const engine = new FakeEngine();
  const { b, types } = broker(engine);
  const begun = await b.begin(1, "en-US");
  const id = begun.ok ? begun.id : 0;
  b.audio(2, id, loud(8000));
  b.audio(1, id + 1, loud(8000));
  b.audio(1, "1", loud(8000));
  b.end(2, id);
  b.abort(2, id);
  assert.equal(engine.sessions[0]!.samples, 0);
  assert.deepEqual(types(), []);
  assert.equal(b.busy, true);
});

test("bad audio is dropped: wrong type, empty, or more than a second", async () => {
  const engine = new FakeEngine();
  const { b } = broker(engine);
  const begun = await b.begin(1, "en-US");
  const id = begun.ok ? begun.id : 0;
  for (const bad of [new Float64Array(10), new Uint8Array(10), [1, 2], "x", null, new Float32Array(0), new Float32Array(MAX_CHUNK_SAMPLES + 1)]) b.audio(1, id, bad);
  assert.equal(engine.sessions[0]!.samples, 0);
  b.audio(1, id, new Float32Array(MAX_CHUNK_SAMPLES));
  assert.equal(engine.sessions[0]!.samples, MAX_CHUNK_SAMPLES);
});

test("a very long session ends like a browser's does, so ADE starts the next one", async () => {
  const { b, types } = broker(new FakeEngine(), { max: 16000 });
  const begun = await b.begin(1, "en-US");
  const id = begun.ok ? begun.id : 0;
  for (let i = 0; i < 12; i++) b.audio(1, id, loud());
  assert.equal(types().at(-1), "end");
  assert.equal(b.busy, false);
});

test("abort and a view going away drop the session and stop the engine", async () => {
  const engine = new FakeEngine();
  const { b, types } = broker(engine);
  const begun = await b.begin(1, "en-US");
  b.abort(1, begun.ok ? begun.id : 0);
  assert.equal(engine.sessions[0]!.aborted, true);
  assert.deepEqual(types(), []);
  await b.begin(3, "en-US");
  b.dropSender(3);
  assert.equal(engine.sessions[1]!.aborted, true);
  assert.equal(b.busy, false);
});

test("an engine that fails to start is an honest error, not a silent success", async () => {
  const engine = new FakeEngine();
  engine.failNext = "The speech engine couldn't load: libonnxruntime.so missing";
  const { b } = broker(engine);
  const result = await b.begin(1, "en-US");
  assert.deepEqual(result, { ok: false, code: "speech-engine-failed", message: "The speech engine couldn't load: libonnxruntime.so missing" });
  assert.equal(b.busy, false);
});

test("an engine error mid-session reaches the page once and frees the engine", async () => {
  let handlers!: EngineHandlers;
  const engine: SpeechEngine = {
    async start(h) {
      handlers = h;
      return { push() {}, finish() {}, abort() {} } satisfies EngineSession;
    },
  };
  const { b, events } = broker(engine);
  await b.begin(1, "en-US");
  handlers.error("speech-engine-failed", "crashed");
  handlers.error("speech-engine-failed", "crashed again");
  assert.equal(events.length, 1);
  assert.equal(events[0]![1].type, "error");
  assert.equal(b.busy, false);
});

// --- the recognition loop -------------------------------------------------------------------

function fakeRecognizer(script: { text: string; endpoint?: boolean }[]) {
  let step = -1;
  const stream: OnlineStreamLike = { acceptWaveform: () => { step++; }, inputFinished: () => undefined };
  const resets: number[] = [];
  const recognizer: OnlineRecognizerLike = {
    createStream: () => stream,
    isReady: () => false,
    decode: () => undefined,
    isEndpoint: () => !!script[Math.min(step, script.length - 1)]?.endpoint,
    reset: () => resets.push(step),
    getResult: () => ({ text: script[Math.min(step, script.length - 1)]?.text ?? "" }),
  };
  return { recognizer, resets };
}

test("recognition loop: new partial text is sent once, an endpoint makes a final and resets", () => {
  const { recognizer, resets } = fakeRecognizer([
    { text: "" },
    { text: "HELLO" },
    { text: "HELLO" },
    { text: "HELLO THERE", endpoint: true },
    { text: "" },
    { text: "I'M BACK" },
  ]);
  const out: string[] = [];
  const run = new RecognitionRun(recognizer, { partial: (t) => out.push(`p:${t}`), final: (t) => out.push(`f:${t}`) });
  for (let i = 0; i < 6; i++) run.push(new Float32Array(1600));
  assert.deepEqual(out, ["p:Hello", "f:Hello there", "p:I'm back"]);
  assert.equal(resets.length, 1);
  run.finish(); // flushes what the model still holds
  assert.equal(out.at(-1), "f:I'm back");
  run.push(new Float32Array(10));
  assert.equal(out.length, 4, "nothing after finish");
});

test("transcripts become ordinary text", () => {
  assert.equal(formatTranscript("  THE YELLOW LAMPS  "), "The yellow lamps");
  assert.equal(formatTranscript("I THINK I'LL GO AND I'M SURE I'VE SEEN IT"), "I think I'll go and I'm sure I've seen it");
  assert.equal(formatTranscript("IT IS A DISH"), "It is a dish");
  assert.equal(formatTranscript("   "), "");
});

// --- the utility process engine -------------------------------------------------------------

function fakeProcess() {
  const sent: ToWorker[] = [];
  let onMessage!: (m: FromWorker) => void;
  let onExit!: (code: number) => void;
  let killed = false;
  const proc: ProcessLike = {
    postMessage: (m) => sent.push(m),
    on: ((event: string, listener: never) => {
      if (event === "message") onMessage = listener;
      else onExit = listener;
    }) as ProcessLike["on"],
    kill: () => {
      killed = true;
      return true;
    },
  };
  return { proc, sent, message: (m: FromWorker) => onMessage(m), exit: (code: number) => onExit(code), killed: () => killed };
}

function handlersLog() {
  const log: string[] = [];
  const handlers: EngineHandlers = {
    partial: (t) => log.push(`partial:${t}`),
    final: (t) => log.push(`final:${t}`),
    done: () => log.push("done"),
    error: (c, m) => log.push(`error:${c}:${m}`),
  };
  return { log, handlers };
}

test("utility engine: loads the model from the checked folder, then routes one session's events", async () => {
  const p = fakeProcess();
  const engine = new UtilityEngine({ fork: () => p.proc, modelDir: () => "/models/x", idleMs: 5 });
  const { log, handlers } = handlersLog();
  const starting = engine.start(handlers);
  assert.deepEqual(p.sent[0], { t: "init", dir: "/models/x", threads: 2 });
  p.message({ t: "ready" });
  const session = await starting;
  assert.deepEqual(p.sent[1], { t: "begin", id: 1 });
  session.push(loud());
  assert.equal(p.sent[2]!.t, "audio");
  p.message({ t: "partial", id: 1, text: "Hi" });
  p.message({ t: "partial", id: 99, text: "someone else" });
  session.finish();
  p.message({ t: "final", id: 1, text: "Hi there" });
  p.message({ t: "ended", id: 1 });
  assert.deepEqual(log, ["partial:Hi", "final:Hi there", "done"]);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(p.killed(), true, "an idle engine is stopped to free memory");
});

test("utility engine: no model on disk refuses to start; a load failure carries the reason", async () => {
  const none = new UtilityEngine({ fork: () => fakeProcess().proc, modelDir: () => null });
  await assert.rejects(none.start(handlersLog().handlers), /Speech model not downloaded/);
  const p = fakeProcess();
  const engine = new UtilityEngine({ fork: () => p.proc, modelDir: () => "/m" });
  const starting = engine.start(handlersLog().handlers);
  p.message({ t: "fatal", message: "libonnxruntime.so: cannot open shared object file" });
  await assert.rejects(starting, /couldn't load: libonnxruntime\.so/);
  assert.equal(p.killed(), true);
});

test("utility engine: dying before it is ready, or mid-session, is reported with the exit code", async () => {
  const early = fakeProcess();
  const engine = new UtilityEngine({ fork: () => early.proc, modelDir: () => "/m" });
  const starting = engine.start(handlersLog().handlers);
  early.exit(139);
  await assert.rejects(starting, /before it was ready \(exit code 139\)/);

  const p = fakeProcess();
  const second = new UtilityEngine({ fork: () => p.proc, modelDir: () => "/m" });
  const { log, handlers } = handlersLog();
  const up = second.start(handlers);
  p.message({ t: "ready" });
  await up;
  p.exit(1);
  assert.deepEqual(log, ["error:speech-engine-failed:The speech engine stopped unexpectedly (exit code 1)."]);
});

test("utility engine: an abort tells the process and ignores whatever it still sends", async () => {
  const p = fakeProcess();
  const engine = new UtilityEngine({ fork: () => p.proc, modelDir: () => "/m" });
  const { log, handlers } = handlersLog();
  const up = engine.start(handlers);
  p.message({ t: "ready" });
  const session = await up;
  session.abort();
  assert.deepEqual(p.sent.at(-1), { t: "abort", id: 1 });
  p.message({ t: "final", id: 1, text: "late" });
  assert.deepEqual(log, []);
});

// --- who may call (IPC) ---------------------------------------------------------------------

function ipcRig() {
  const handlers = new Map<string, (e: FrameEvent, ...a: unknown[]) => unknown>();
  const ons = new Map<string, (e: FrameEvent, ...a: unknown[]) => void>();
  const engine = new FakeEngine();
  const { b } = broker(engine);
  let downloads = 0;
  let cancels = 0;
  const store = {
    status: () => ({ state: "ready", languages: ["en"], modelName: "m" }) as const,
    download: async () => (downloads++, { ok: true } as const),
    cancel: () => void cancels++,
  };
  const ipc = new SpeechIpc({
    ipc: { handle: (c, l) => void handlers.set(c, l), on: (c, l) => void ons.set(c, l) },
    broker: b,
    store: store as never,
    unavailable: null,
  });
  const sent: [string, unknown][] = [];
  ipc.register(5, { origin: "http://srv.test:3100", send: (c, p) => void sent.push([c, p]) });
  const frame = (url: string, parent: unknown = null): FrameEvent => ({ sender: { id: 5 }, senderFrame: { url, parent } });
  return { ipc, handlers, ons, engine, frame, counts: () => ({ downloads, cancels }), sent };
}

test("ipc: only the registered view's main frame, on its own origin, may call", async () => {
  const r = ipcRig();
  const ok = r.frame("http://srv.test:3100/some/page");
  assert.deepEqual(await r.handlers.get(SPEECH_CH.status)!(ok), { state: "ready", languages: ["en"], modelName: "m" });
  const denied: FrameEvent[] = [
    r.frame("http://evil.test:3100/"), // navigated elsewhere
    r.frame("http://srv.test:3100/", {}), // a subframe
    { sender: { id: 6 }, senderFrame: { url: "http://srv.test:3100/", parent: null } }, // not registered (the shell)
    { sender: { id: 5 }, senderFrame: null },
    r.frame("garbage"),
  ];
  for (const event of denied) {
    await assert.rejects(Promise.resolve().then(() => r.handlers.get(SPEECH_CH.status)!(event)), /not available/);
    await assert.rejects(Promise.resolve().then(() => r.handlers.get(SPEECH_CH.begin)!(event, "en-US")));
    await assert.rejects(Promise.resolve().then(() => r.handlers.get(SPEECH_CH.download)!(event)));
    r.ons.get(SPEECH_CH.cancelDownload)!(event);
    r.ons.get(SPEECH_CH.audio)!(event, 1, loud());
  }
  assert.deepEqual(r.counts(), { downloads: 0, cancels: 0 });
  assert.equal(r.engine.sessions.length, 0);
});

test("ipc: a call from the right frame reaches the broker and events come back to that view only", async () => {
  const r = ipcRig();
  const ok = r.frame("http://srv.test:3100/");
  const begun = (await r.handlers.get(SPEECH_CH.begin)!(ok, "en-US")) as { ok: boolean; id: number };
  assert.equal(begun.ok, true);
  for (let i = 0; i < 6; i++) r.ons.get(SPEECH_CH.audio)!(ok, begun.id, loud());
  r.ons.get(SPEECH_CH.end)!(ok, begun.id);
  r.ipc.sendEvent(5, { id: begun.id, type: "end" });
  assert.equal(r.engine.sessions[0]!.audible, 9600);
  assert.deepEqual(await r.handlers.get(SPEECH_CH.download)!(ok), { ok: true });
  r.ons.get(SPEECH_CH.cancelDownload)!(ok);
  assert.deepEqual(r.counts(), { downloads: 1, cancels: 1 });
  assert.equal(r.sent.at(-1)![0], SPEECH_CH.event);
});

test("ipc: a page navigating away ends its session", async () => {
  const r = ipcRig();
  await r.handlers.get(SPEECH_CH.begin)!(r.frame("http://srv.test:3100/"), "en-US");
  r.ipc.navigated(5);
  assert.equal(r.engine.sessions[0]!.aborted, true);
});

test("ipc: when the engine can't exist here, the page is told so rather than offered a download", async () => {
  const handlers = new Map<string, (e: FrameEvent, ...a: unknown[]) => unknown>();
  const ipc = new SpeechIpc({
    ipc: { handle: (c, l) => void handlers.set(c, l), on: () => undefined },
    broker: broker().b,
    store: { status: () => ({ state: "absent" }) } as never,
    unavailable: "Dictation isn't available in this build.",
  });
  ipc.register(5, { origin: "http://srv.test:3100", send: () => undefined });
  const ok: FrameEvent = { sender: { id: 5 }, senderFrame: { url: "http://srv.test:3100/", parent: null } };
  assert.deepEqual(await handlers.get(SPEECH_CH.status)!(ok), { state: "unavailable", message: "Dictation isn't available in this build." });
  assert.deepEqual(await handlers.get(SPEECH_CH.download)!(ok), { ok: false, message: "Dictation isn't available in this build." });
  assert.equal(((await handlers.get(SPEECH_CH.begin)!(ok, "en-US")) as { ok: boolean }).ok, false);
});

// --- the preload bridge ---------------------------------------------------------------------

function bridgeRig(activated = true) {
  const invoked: [string, unknown[]][] = [];
  const sent: [string, unknown[]][] = [];
  const listeners = new Map<string, Set<(e: unknown, p: unknown) => void>>();
  const ipc: RendererIpc = {
    invoke: async (channel, ...args) => (invoked.push([channel, args]), { ok: true, id: 1 }),
    send: (channel, ...args) => void sent.push([channel, args]),
    on: (channel, l) => void (listeners.get(channel) ?? listeners.set(channel, new Set()).get(channel)!).add(l),
    removeListener: (channel, l) => void listeners.get(channel)?.delete(l),
  };
  return { bridge: createSpeechBridge(ipc, () => activated), invoked, sent, listeners };
}

test("bridge: exposes exactly the nine speech calls and nothing generic", () => {
  const { bridge } = bridgeRig();
  assert.deepEqual(Object.keys(bridge).sort(), ["abort", "begin", "cancelDownload", "download", "end", "onEvent", "onStatus", "push", "status"]);
});

test("bridge: downloads only after a real click (user activation)", async () => {
  const idle = bridgeRig(false);
  assert.deepEqual(await idle.bridge.download(), { ok: false, message: "Click the Download button to start the download." });
  assert.equal(idle.invoked.length, 0);
  const clicked = bridgeRig(true);
  await clicked.bridge.download();
  assert.equal(clicked.invoked[0]![0], SPEECH_CH.download);
});

test("bridge: bad arguments never leave the page", async () => {
  const { bridge, invoked, sent } = bridgeRig();
  const refused = await bridge.begin("<script>" as never);
  assert.equal(refused.ok, false);
  assert.equal(invoked.length, 0);
  bridge.push(0, loud());
  bridge.push(1, new Float64Array(5) as never);
  bridge.push(1, "x" as never);
  bridge.push(1, new Float32Array(MAX_CHUNK_SAMPLES + 1));
  bridge.end("1" as never);
  bridge.abort(-1);
  assert.equal(sent.length, 0);
  bridge.push(1, loud());
  bridge.end(1);
  bridge.abort(1);
  assert.deepEqual(sent.map(([c]) => c), [SPEECH_CH.audio, SPEECH_CH.end, SPEECH_CH.abort]);
});

test("bridge: subscriptions deliver events and unsubscribe cleanly; a throwing listener is contained", () => {
  const { bridge, listeners } = bridgeRig();
  const seen: unknown[] = [];
  const off = bridge.onEvent((e) => seen.push(e));
  bridge.onEvent(() => {
    throw new Error("page bug");
  });
  const set = listeners.get(SPEECH_CH.event)!;
  const originalError = console.error;
  console.error = () => undefined;
  try {
    for (const l of set) l({}, { id: 1, type: "end" });
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(seen, [{ id: 1, type: "end" }]);
  off();
  assert.equal(set.size, 1);
  assert.equal(typeof bridge.onStatus(null as never), "function");
});
