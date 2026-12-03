// The speech preload is the only preload a server view gets. These checks fail if someone
// widens it: more imports, another exposed object, or the shell's preload wired into a server view.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const DESKTOP = path.resolve(import.meta.dirname, "..");
const read = (f: string) => readFileSync(path.join(DESKTOP, f), "utf8");

test("preload/speech.ts imports only electron's bridge pieces and the checked speech bridge", () => {
  const source = read("preload/speech.ts");
  const imports = [...source.matchAll(/^import .* from "([^"]+)";/gm)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ["../shared/speech-bridge.ts", "electron"]);
  assert.match(source, /import \{ contextBridge, ipcRenderer \} from "electron";/);
  assert.equal([...source.matchAll(/exposeInMainWorld\(/g)].length, 1);
  assert.match(source, /exposeInMainWorld\("adeDesktop", \{ speech: Object\.freeze\(\{ \.\.\.speech \}\) \}\)/);
  // ipcRenderer is handed to the bridge, never exposed.
  assert.doesNotMatch(source, /exposeInMainWorld\([^)]*ipcRenderer/);
});

test("the speech bridge talks only on speech: channels", () => {
  const source = read("shared/speech-bridge.ts");
  const channels = [...source.matchAll(/ipc\.(?:invoke|send|on|removeListener)\(\s*([^,)]+)/g)].map((m) => m[1]);
  for (const channel of channels) assert.match(channel ?? "", /^(SPEECH_CH\.\w+|channel)$/);
  assert.doesNotMatch(source, /shell:/);
  const ch = read("shared/speech.ts");
  for (const name of [...ch.matchAll(/:\s*"([^"]+)"/g)].map((m) => m[1])) if (name?.includes(":")) assert.match(name, /^speech:/);
});

test("server views get the speech preload; the shell's preload stays with the shell window", () => {
  const desktop = read("main/desktop.ts");
  const views = desktop.slice(desktop.indexOf("#createView("), desktop.indexOf("hardenServerContents(wc"));
  assert.match(views, /preload: this\.opts\.speechPreload/);
  assert.doesNotMatch(views, /this\.opts\.preload\b/);
  assert.match(desktop, /webPreferences: \{ \.\.\.SECURE_PREFERENCES, preload: this\.opts\.preload \}/);
});

test("the bridge sends a fresh copy of each audio chunk, never the page's own buffer", async () => {
  const { createSpeechBridge } = await import("../shared/speech-bridge.ts");
  const sent: unknown[][] = [];
  const bridge = createSpeechBridge(
    { invoke: async () => undefined, send: (_c, ...args) => void sent.push(args), on: () => undefined, removeListener: () => undefined },
    () => true,
  );
  const id = 1;
  const samples = new Float32Array([0.1, 0.2, 0.3]);
  bridge.push(id, samples);
  assert.equal(sent.length, 1);
  const copy = sent[0]?.[1] as Float32Array;
  assert.notEqual(copy, samples);
  assert.notEqual(copy.buffer, samples.buffer);
  samples[0] = 9;
  assert.equal(copy[0]?.toFixed(1), "0.1");
});
