// ADE's dictation inside ADE Desktop: microphone permission, the speech preload, the model
// download, and a dictation whose transcript reaches the page. Chromium's fake microphone plays
// e2e/fixtures/speech-sample.wav (LibriSpeech utterance 1089-134686-0000, CC BY 4.0) in place
// of a real device. The default run uses a fake recognizer and a tiny fake model served locally
// (no network, no real model); the real model has its own test at the end, off by default.
import { expect, test, type Page } from "@playwright/test";
import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { connectByAddress, launch, serverPage, tmpRoot, type Launched } from "./helpers.ts";
import { startSpeechFixture, TINY_FILES, type SpeechFixture } from "./speech-fixture.ts";

const WAV = path.join(import.meta.dirname, "fixtures/speech-sample.wav");
const MIC = ["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${WAV}`];

let l: Launched | null = null;
let fixture: SpeechFixture | null = null;
test.afterEach(async () => {
  await l?.close();
  await fixture?.close();
  l = fixture = null;
});

type SpeechState = {
  statuses: { state: string; sizeBytes?: number; receivedBytes?: number; message?: string }[];
  events: string[];
  results: [string, boolean][][];
  errors: { error: string; message: string }[];
  download?: { ok: boolean; message?: string };
  lang: string;
  micLabel?: string;
};
const speech = (page: Page) => page.evaluate(() => (window as unknown as { __speech: unknown }).__speech) as Promise<SpeechState>;
const lastStatus = async (page: Page) => (await speech(page)).statuses.at(-1);

async function open(opts: { engine?: "fake" | "real"; root?: string; mic?: boolean } = {}) {
  const root = opts.root ?? tmpRoot();
  mkdirSync(root, { recursive: true });
  fixture = await startSpeechFixture(root);
  l = await launch({
    root,
    args: opts.mic === false ? [] : MIC,
    env: {
      ...(opts.engine === "real" ? {} : { ADE_DESKTOP_SPEECH_ENGINE: "fake", ADE_DESKTOP_SPEECH_MANIFEST: fixture.manifestPath }),
    },
  });
  await connectByAddress(l.shell, fixture.origin);
  const page = await serverPage(l.app, fixture.origin);
  await expect(page.locator("#name")).toHaveText("speech");
  return page;
}

test("a server view's page gets the speech bridge and nothing else from ADE Desktop", async () => {
  const page = await open();
  const exposed = await page.evaluate(() => ({
    top: Object.keys((window as unknown as { adeDesktop: object }).adeDesktop),
    speech: Object.keys((window as unknown as { adeDesktop: { speech: object } }).adeDesktop.speech).sort(),
    frozen: Object.isFrozen((window as unknown as { adeDesktop: { speech: object } }).adeDesktop.speech),
    node: [typeof (window as unknown as { require?: unknown }).require, typeof (window as unknown as { process?: unknown }).process],
    shellApi: typeof (window as unknown as { adeDesktop: { getState?: unknown } }).adeDesktop.getState,
  }));
  expect(exposed.top).toEqual(["speech"]);
  expect(exposed.speech).toEqual(["abort", "begin", "cancelDownload", "download", "end", "onEvent", "onStatus", "push", "status"]);
  expect(exposed.node).toEqual(["undefined", "undefined"]);
  expect(exposed.shellApi).toBe("undefined");
});

test("the microphone is allowed for the server's own page; camera and screen capture are not", async () => {
  const page = await open();
  const outcome = await page.evaluate(async () => {
    const result: Record<string, string> = {};
    const attempt = async (name: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
        result[name] = "allowed";
      } catch (e) {
        result[name] = (e as Error).name;
      }
    };
    await attempt("audio", async () => (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()));
    await attempt("video", () => navigator.mediaDevices.getUserMedia({ video: true }));
    await attempt("audio+video", () => navigator.mediaDevices.getUserMedia({ audio: true, video: true }));
    await attempt("screen", () => navigator.mediaDevices.getDisplayMedia({ video: true }));
    const labels = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput").map((d) => d.label);
    result["labels"] = labels.some((x) => x.length > 0) ? "named" : "hidden";
    return result;
  });
  expect(outcome["audio"]).toBe("allowed");
  expect(outcome["video"]).toBe("NotAllowedError");
  expect(outcome["audio+video"]).toBe("NotAllowedError");
  expect(outcome["screen"]).toMatch(/NotAllowedError|NotSupportedError|AbortError/);
  expect(outcome["labels"]).toBe("named");
});

test("first use: the model is absent with its size; a script alone can't start the download", async () => {
  const page = await open();
  const status = await lastStatus(page);
  const total = Object.values(TINY_FILES).reduce((n, b) => n + b.length, 0);
  expect(status).toMatchObject({ state: "absent", sizeBytes: total });
  // No click: refused, and the server saw no download request.
  // (Playwright's own evaluate counts as a user gesture, so ask over raw CDP with userGesture off.)
  const cdp = await page.context().newCDPSession(page);
  // Playwright's own calls above activated the page; wait out the (5 s) transient activation.
  await expect
    .poll(async () => (await cdp.send("Runtime.evaluate", { expression: "navigator.userActivation.isActive", returnByValue: true, userGesture: false })).result.value, { timeout: 15_000 })
    .toBe(false);
  const { result } = await cdp.send("Runtime.evaluate", {
    expression: "window.adeDesktop.speech.download()",
    awaitPromise: true,
    returnByValue: true,
    userGesture: false,
  });
  expect(result.value).toMatchObject({ ok: false, message: expect.stringContaining("Click the Download button") });
  expect(fixture?.hits.some((h) => h.includes("/model/"))).toBe(false);
});

test("dictating before the model is downloaded fails honestly with 'Speech model not downloaded.'", async () => {
  const page = await open();
  await page.locator("#dictate").click();
  await expect.poll(async () => (await speech(page)).errors).toEqual([{ error: "speech-model-missing", message: "Speech model not downloaded." }]);
  expect((await speech(page)).events).toEqual(["error", "end"]);
});

test("download after a click shows progress, verifies the files and ends 'ready'; nothing is fetched before", async () => {
  const page = await open();
  expect(fixture?.hits.filter((h) => h.includes("/model/"))).toEqual([]);
  await page.locator("#download").click();
  await expect.poll(async () => (await lastStatus(page))?.state).toBe("ready");
  const kinds = (await speech(page)).statuses.map((s) => s.state);
  expect(kinds).toContain("downloading");
  expect(kinds.indexOf("downloading")).toBeLessThan(kinds.lastIndexOf("ready"));
  const downloaded = (await speech(page)).statuses.filter((s) => s.state === "downloading").map((s) => s.receivedBytes ?? 0);
  expect(downloaded.at(-1)).toBeGreaterThan(0);
  const dir = path.join(l!.root, "u", "speech", "e2e-tiny");
  expect(readdirSync(dir).sort()).toEqual([...Object.keys(TINY_FILES), "ready.json"].sort());
});

test("a corrupted download is refused and the page is told why; the retry succeeds", async () => {
  const page = await open();
  fixture!.tamper(true);
  await page.locator("#download").click();
  await expect.poll(async () => (await lastStatus(page))?.state).toBe("error");
  expect((await lastStatus(page))?.message).toMatch(/encoder\.int8\.onnx doesn't match/);
  expect(existsSync(path.join(l!.root, "u", "speech", "e2e-tiny"))).toBe(false);
  fixture!.tamper(false);
  await page.locator("#download").click();
  await expect.poll(async () => (await lastStatus(page))?.state).toBe("ready");
});

test("cancel stops a download midway and the model stays absent", async () => {
  const page = await open();
  fixture!.hold(true);
  await page.locator("#download").click();
  await expect.poll(async () => (await lastStatus(page))?.state).toBe("downloading");
  await page.locator("#cancel").click();
  await expect.poll(async () => (await lastStatus(page))?.state).toBe("absent");
  fixture!.hold(false);
  expect(existsSync(path.join(l!.root, "u", "speech", "e2e-tiny"))).toBe(false);
});

test("dictation end to end: the page's microphone audio reaches the recognizer and the transcript reaches the page", async () => {
  const page = await open();
  await page.locator("#download").click();
  await expect.poll(async () => (await lastStatus(page))?.state).toBe("ready");

  await page.locator("#dictate").click();
  // Interim first (the fake recognizer needs half a second of real sound), in the page's language.
  await expect.poll(async () => (await speech(page)).results.flat().some(([text, final]) => text === "Hello" && !final), { timeout: 15_000 }).toBe(true);
  await page.locator("#stop").click();
  await expect.poll(async () => (await speech(page)).events.at(-1)).toBe("end");
  const state = await speech(page);
  expect(state.errors).toEqual([]);
  expect(state.events).toEqual(["start", "audiostart", "audioend", "end"]);
  expect(state.results.at(-1)).toEqual([["Hello world from ADE Desktop", true]]);
  expect(state.micLabel).toMatch(/fake/i);
  // The recognizer heard the fixture's audio, 16 kHz, through the page's own capture.
  const heard = await l!.app.evaluate(() => {
    const api = (globalThis as unknown as { __adeDesktop: { speechSessions(): { samples: number; audible: number; aborted: boolean }[] } }).__adeDesktop;
    return api.speechSessions();
  });
  expect(heard).toHaveLength(1);
  expect(heard[0]!.audible).toBeGreaterThan(8000);
  expect(heard[0]!.aborted).toBe(false);
});

test("hiding the server's view ends its dictation session, so it can't hold the engine", async () => {
  const page = await open();
  await page.locator("#download").click();
  await expect.poll(async () => (await lastStatus(page))?.state).toBe("ready");
  await page.locator("#dictate").click();
  await expect.poll(async () => (await speech(page)).events.includes("start"), { timeout: 15_000 }).toBe(true);
  await l!.shell.evaluate(() => (window as unknown as { adeDesktop: { home(): Promise<void> } }).adeDesktop.home());
  await expect
    .poll(() =>
      l!.app.evaluate(() => {
        const api = (globalThis as unknown as { __adeDesktop: { speechSessions(): { aborted: boolean }[] } }).__adeDesktop;
        return api.speechSessions().map((x) => x.aborted);
      }),
    )
    .toEqual([true]);
});

test("a language the model doesn't know is an honest error, not silence", async () => {
  const page = await open();
  await page.locator("#download").click();
  await expect.poll(async () => (await lastStatus(page))?.state).toBe("ready");
  await page.evaluate(() => ((window as unknown as { __speech: { lang: string } }).__speech.lang = "fr-FR"));
  await page.locator("#dictate").click();
  await expect.poll(async () => (await speech(page)).errors.length).toBe(1);
  const [error] = (await speech(page)).errors;
  expect(error?.error).toBe("speech-language-unsupported");
  expect(error?.message).toMatch(/understands en only.*fr-FR/);
});

test("a downloaded model is still there after a restart, with no new download", async () => {
  const page = await open();
  await page.locator("#download").click();
  await expect.poll(async () => (await lastStatus(page))?.state).toBe("ready");
  const root = l!.root;
  await l!.quit();
  await fixture!.close();
  l = null;
  const again = await open({ root });
  await expect.poll(async () => (await lastStatus(again))?.state).toBe("ready");
  expect(fixture?.hits.filter((h) => h.includes("/model/"))).toEqual([]);
});

// The real thing: the English model in the utility process, fed by Chromium's fake microphone.
// Off by default (it needs the 73 MB model). Run it with
//   ADE_DESKTOP_REAL_SPEECH_MODEL=<folder with encoder/decoder/joiner .int8.onnx and tokens.txt as
//   downloaded from the manifest in main/speech/manifest.ts> npm run e2e -- speech
const REAL = process.env["ADE_DESKTOP_REAL_SPEECH_MODEL"];
test("real model: the sample sentence is recognized on this computer", async () => {
  test.skip(!REAL || !existsSync(REAL), "set ADE_DESKTOP_REAL_SPEECH_MODEL to run the real-model test");
  test.setTimeout(120_000);
  const root = tmpRoot();
  const target = path.join(root, "u", "speech", "zipformer-en-2023-06-26-int8");
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(REAL!, target, { recursive: true });
  const page = await open({ engine: "real", root });
  await expect.poll(async () => (await lastStatus(page))?.state, { timeout: 60_000 }).toBe("ready");
  await page.locator("#dictate").click();
  await expect
    .poll(async () => (await speech(page)).results.at(-1)?.map(([t]) => t).join(" ").toLowerCase() ?? "", { timeout: 60_000 })
    .toContain("yellow lamps would light up here and there");
  await page.locator("#stop").click();
  await expect.poll(async () => (await speech(page)).events.at(-1)).toBe("end");
  expect((await speech(page)).errors).toEqual([]);
  expect((await speech(page)).results.at(-1)?.every(([, final]) => final)).toBe(true);
});
