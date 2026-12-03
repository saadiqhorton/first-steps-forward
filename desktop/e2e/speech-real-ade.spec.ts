// ADE's real composer inside ADE Desktop (a real ADE server from this repo's build, see
// real-ade.ts): the microphone button offers the speech model with its size, downloads it from a
// local fixture (fake model, fake recognizer, Chromium's fake microphone), and the dictated words
// land in the message box. Also checked at 90% zoom, the zoom ADE is viewed at.
import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { launch, serverPage, connectByAddress, type Launched } from "./helpers.ts";
import { startRealAde, type RealAde } from "./real-ade.ts";
import { startSpeechFixture, type SpeechFixture } from "./speech-fixture.ts";

const WAV = path.join(import.meta.dirname, "fixtures/speech-sample.wav");

let ade: RealAde | null = null;
let l: Launched | null = null;
let fixture: SpeechFixture | null = null;
test.afterEach(async () => {
  await l?.close();
  await ade?.stop();
  await fixture?.close();
  l = ade = fixture = null;
});

test("ADE's composer: ask, download with progress, dictate into the message box (at 90% zoom)", async () => {
  ade = await startRealAde({ password: null });
  const root = path.join(ade.home, "..", "d");
  mkdirSync(root, { recursive: true });
  fixture = await startSpeechFixture(root);
  l = await launch({
    args: ["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${WAV}`],
    env: { ADE_DESKTOP_SPEECH_ENGINE: "fake", ADE_DESKTOP_SPEECH_MANIFEST: fixture.manifestPath },
  });
  await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1280, 900));
  await connectByAddress(l.shell, `${ade.origin}/?token=${ade.token}`);
  const page = await serverPage(l.app, ade.origin);
  await page.goto(`${ade.origin}/workspace/assistant`);
  // ADE is viewed at 90% zoom: the prompt must fit and work there.
  await l.app.evaluate(({ webContents }) => {
    for (const wc of webContents.getAllWebContents()) if (wc.getURL().startsWith("http://127.0.0.2")) wc.setZoomFactor(0.9);
  });
  const mic = page.getByRole("button", { name: "Start dictation" });
  await expect(mic).toBeVisible();
  await mic.click();

  // 1. Ask first: what it is, its size and licence, a Download button and a way out. Nothing fetched yet.
  const prompt = page.getByRole("group", { name: "Dictation speech model" });
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("Dictation needs a speech model");
  await expect(prompt).toContainText("0.1 MB");
  await expect(prompt).toContainText("MIT licence");
  await expect(prompt.getByRole("button", { name: "Not now" })).toBeVisible();
  expect(fixture.hits.some((h) => h.includes("/model/"))).toBe(false);
  await page.screenshot({ path: "test-results/screens/speech-ade-prompt.png" });

  // 2. Not now closes it, and the mic offers it again.
  await prompt.getByRole("button", { name: "Not now" }).click();
  await expect(prompt).toBeHidden();
  await mic.click();
  await expect(prompt).toBeVisible();

  // 3. Download: it ends 'ready' and offers to start.
  await prompt.getByRole("button", { name: /^Download/ }).click();
  await expect(prompt.getByRole("button", { name: "Start dictation" })).toBeVisible();
  await expect(prompt).toContainText("The speech model is ready.");
  await page.screenshot({ path: "test-results/screens/speech-ade-ready.png" });

  // 4. Start: the recognizer hears the fake microphone and the words land in the message box.
  await prompt.getByRole("button", { name: "Start dictation" }).click();
  const box = page.getByPlaceholder("Ask Luna");
  await expect(prompt).toBeHidden();
  await expect(page.getByRole("button", { name: "Stop dictation" })).toBeVisible({ timeout: 15_000 });
  await expect(box).toHaveValue(/Hello/, { timeout: 15_000 }); // interim text shows while you speak
  await page.screenshot({ path: "test-results/screens/speech-ade-listening.png" });
  await page.getByRole("button", { name: "Stop dictation" }).click();
  await expect(box).toHaveValue("Hello world from ADE Desktop", { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Start dictation" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  // Second use goes straight to listening: the model is already there.
  await mic.click();
  await expect(page.getByRole("button", { name: "Stop dictation" })).toBeVisible({ timeout: 15_000 });
  await expect(prompt).toBeHidden();
  await page.getByRole("button", { name: "Stop dictation" }).click();
});
