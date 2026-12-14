// An FSF-like server for the speech e2e tests. It serves a page titled FSF that behaves like
// FSF's dictation (getUserMedia, then SpeechRecognition.start(track)), the real
// desktopRecognition.mjs from the repo, and a tiny "model" the app can download with no network.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

const REPO = path.resolve(import.meta.dirname, "../..");
const SHIM = path.join(REPO, "src/lib/fsf/dictation/desktopRecognition.mjs");

export const TINY_FILES = {
  "encoder.int8.onnx": Buffer.from("e".repeat(60_000)),
  "decoder.int8.onnx": Buffer.from("d".repeat(20_000)),
  "joiner.int8.onnx": Buffer.from("j".repeat(10_000)),
  "tokens.txt": Buffer.from("<blk> 0\n"),
} as const;

export type SpeechFixture = {
  origin: string;
  manifestPath: string;
  /** While held, the model download stalls halfway so a test can cancel it. */
  hold(on: boolean): void;
  /** Serve a corrupted encoder (same size, other bytes). */
  tamper(on: boolean): void;
  hits: string[];
  close(): Promise<void>;
};

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>First Steps Forward speech fixture</title></head>
<body>
<h1 id="name">speech</h1>
<button id="download" type="button">Download</button>
<button id="cancel" type="button">Cancel</button>
<button id="dictate" type="button">Dictate</button>
<button id="stop" type="button">Stop</button>
<pre id="status"></pre>
<script type="module">
import { createDesktopRecognition } from "/shim.mjs";
const bridge = window.fsfDesktop && window.fsfDesktop.speech;
const state = { statuses: [], events: [], results: [], errors: [], lang: "en-US" };
window.__speech = state;
document.title = "First Steps Forward speech fixture";
if (bridge) {
  bridge.status().then((s) => { state.statuses.push(s); });
  bridge.onStatus((s) => { state.statuses.push(s); document.getElementById("status").textContent = JSON.stringify(s); });
}
document.getElementById("download").onclick = async () => { state.download = await bridge.download(); };
document.getElementById("cancel").onclick = () => bridge.cancelDownload();
let recognition = null;
document.getElementById("dictate").onclick = async () => {
  state.events = []; state.results = []; state.errors = [];
  // What FSF's useDictation does: open the microphone, then hand the track to start().
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const track = stream.getAudioTracks()[0];
  state.micLabel = track.label;
  const Recognition = createDesktopRecognition(bridge);
  recognition = new Recognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = state.lang;
  for (const name of ["start", "audiostart", "audioend", "end"]) recognition["on" + name] = () => { state.events.push(name); if (name === "end") stream.getTracks().forEach((t) => t.stop()); };
  recognition.onresult = (e) => { state.results.push(Array.from(e.results, (r) => [r[0].transcript, r.isFinal])); };
  recognition.onerror = (e) => { state.errors.push({ error: e.error, message: e.message }); state.events.push("error"); };
  recognition.start(track);
};
document.getElementById("stop").onclick = () => recognition && recognition.stop();
</script></body></html>`;

export async function startSpeechFixture(dir: string): Promise<SpeechFixture> {
  const hits: string[] = [];
  let held = false;
  let tampered = false;
  const shim = readFileSync(SHIM);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    hits.push(`${req.method} ${url.pathname}`);
    if (url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(PAGE.replace("First Steps Forward speech fixture", "First Steps Forward speech fixture"));
    }
    if (url.pathname === "/shim.mjs") {
      res.writeHead(200, { "content-type": "text/javascript" });
      return res.end(shim);
    }
    if (url.pathname === "/api/hello") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ fsf: true, name: "speech", version: "0.1.17", pairing: false, tls: false }));
    }
    const file = url.pathname.startsWith("/model/") ? (TINY_FILES as Record<string, Buffer>)[url.pathname.slice(7)] : undefined;
    if (file) {
      const body = tampered && url.pathname.endsWith("encoder.int8.onnx") ? Buffer.from("x".repeat(file.length)) : file;
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": body.length });
      if (!held) return res.end(body);
      res.write(body.subarray(0, body.length / 2));
      const timer = setInterval(() => {
        if (!held) {
          clearInterval(timer);
          res.end(body.subarray(body.length / 2));
        }
      }, 20);
      res.on("close", () => clearInterval(timer));
      return undefined;
    }
    res.writeHead(404);
    return res.end("not found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const manifestPath = path.join(dir, "speech-manifest.json");
  writeFileSync(
    manifestPath,
    JSON.stringify({
      id: "e2e-tiny",
      name: "Test speech model",
      license: "MIT",
      languages: ["en"],
      allowHttp: true,
      files: Object.entries(TINY_FILES).map(([name, body]) => ({
        name,
        url: `${origin}/model/${name}`,
        size: body.length,
        sha256: createHash("sha256").update(body).digest("hex"),
      })),
    }),
  );
  return {
    origin,
    manifestPath,
    hits,
    hold: (on) => {
      held = on;
    },
    tamper: (on) => {
      tampered = on;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
