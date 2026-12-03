// The speech utility process: loads sherpa-onnx's native recognizer and runs dictation
// sessions sent by the main process. No network, no window, and only the model folder it is
// told about. Started by utility-engine.ts through Electron's utilityProcess.
import { createRequire } from "node:module";
import path from "node:path";
import { RecognitionRun, type OnlineRecognizerLike } from "./engine-core.ts";
import type { FromWorker, ToWorker } from "./worker-protocol.ts";

type Port = { postMessage(message: FromWorker): void; on(event: "message", listener: (e: { data: ToWorker }) => void): void };
const port = (process as unknown as { parentPort?: Port }).parentPort;
if (!port) throw new Error("speech worker must run as an Electron utility process");

const send = (message: FromWorker) => port.postMessage(message);

let recognizer: OnlineRecognizerLike | null = null;
let current: { id: number; run: RecognitionRun } | null = null;

function loadRecognizer(dir: string, threads: number): OnlineRecognizerLike {
  const sherpa = createRequire(import.meta.url)("sherpa-onnx-node") as {
    OnlineRecognizer: new (config: unknown) => OnlineRecognizerLike;
  };
  const file = (name: string) => path.join(dir, name);
  return new sherpa.OnlineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: file("encoder.int8.onnx"), decoder: file("decoder.int8.onnx"), joiner: file("joiner.int8.onnx") },
      tokens: file("tokens.txt"),
      numThreads: threads,
      provider: "cpu",
      debug: 0,
    },
    decodingMethod: "greedy_search",
    enableEndpoint: 1,
    rule1MinTrailingSilence: 2.4,
    rule2MinTrailingSilence: 1.0,
    rule3MinUtteranceLength: 20,
  });
}

port.on("message", ({ data }) => {
  try {
    switch (data.t) {
      case "init":
        recognizer = loadRecognizer(data.dir, data.threads);
        send({ t: "ready" });
        return;
      case "begin": {
        if (!recognizer) return send({ t: "error", id: data.id, message: "The speech engine isn't loaded." });
        const id = data.id;
        current = {
          id,
          run: new RecognitionRun(recognizer, {
            partial: (text) => send({ t: "partial", id, text }),
            final: (text) => send({ t: "final", id, text }),
          }),
        };
        return;
      }
      case "audio":
        if (current?.id === data.id) current.run.push(data.samples);
        return;
      case "end":
        if (current?.id !== data.id) return;
        current.run.finish();
        current = null;
        send({ t: "ended", id: data.id });
        return;
      case "abort":
        if (current?.id === data.id) {
          current.run.abort();
          current = null;
        }
        return;
    }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (data.t === "init") send({ t: "fatal", message });
    else if ("id" in data) {
      current = null;
      send({ t: "error", id: data.id, message });
    }
  }
});
