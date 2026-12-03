// The speech model ADE Desktop can download. Everything is pinned: the Hugging Face commit in
// every URL, each file's size and SHA-256. A file that doesn't match is refused.
//
// Model: sherpa-onnx streaming Zipformer transducer, English (k2-fsa / next-gen Kaldi,
// "streaming-zipformer-en-2023-06-26", int8). Apache-2.0. Trained on LibriSpeech
// (CC BY 4.0). It writes text in capitals with no punctuation (see text.ts).
export type ModelFile = { name: string; url: string; size: number; sha256: string };
export type ModelManifest = {
  id: string;
  name: string;
  license: string;
  /** Primary language subtags the model understands. */
  languages: string[];
  files: ModelFile[];
  /** Only the e2e fixture manifest may use http. */
  allowHttp?: boolean;
};

const BASE =
  "https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-en-2023-06-26/resolve/672fbf1b30579d6585301139bb363f42a0ad4a24";

export const DEFAULT_MANIFEST: ModelManifest = {
  id: "zipformer-en-2023-06-26-int8",
  name: "English speech model",
  license: "Apache-2.0",
  languages: ["en"],
  files: [
    {
      name: "encoder.int8.onnx",
      url: `${BASE}/encoder-epoch-99-avg-1-chunk-16-left-64.int8.onnx`,
      size: 71_082_637,
      sha256: "0d072fd4ef956294ba9db9e9a71a541ac70659095ec4934c8453d8b2fe740187",
    },
    {
      name: "decoder.int8.onnx",
      url: `${BASE}/decoder-epoch-99-avg-1-chunk-16-left-64.int8.onnx`,
      size: 1_307_236,
      sha256: "98da299f471e38bb4e1a8df579b8cc9122d6039576a77e357b3c60f17dd83b02",
    },
    {
      name: "joiner.int8.onnx",
      url: `${BASE}/joiner-epoch-99-avg-1-chunk-16-left-64.int8.onnx`,
      size: 259_335,
      sha256: "d944208d660d67c8d72cd2acaeac971fa5ceb8c80e76c1968148846fedd6e297",
    },
    {
      name: "tokens.txt",
      url: `${BASE}/tokens.txt`,
      size: 5_048,
      sha256: "49e3c2646595fd907228b3c6787069658f67b17377c60aeb8619c4551b2316fb",
    },
  ],
};

export function totalSize(manifest: ModelManifest): number {
  return manifest.files.reduce((sum, file) => sum + file.size, 0);
}

/** Checks a manifest read from the test environment. */
export function parseManifest(raw: unknown): ModelManifest {
  const m = raw as Partial<ModelManifest> | null;
  const ok =
    m &&
    typeof m.id === "string" &&
    /^[A-Za-z0-9._-]{1,64}$/.test(m.id) &&
    typeof m.name === "string" &&
    typeof m.license === "string" &&
    Array.isArray(m.languages) &&
    Array.isArray(m.files) &&
    m.files.length > 0 &&
    m.files.every(
      (f) =>
        typeof f?.name === "string" &&
        /^[A-Za-z0-9._-]{1,64}$/.test(f.name) &&
        typeof f.url === "string" &&
        Number.isSafeInteger(f.size) &&
        f.size >= 0 &&
        typeof f.sha256 === "string" &&
        /^[0-9a-f]{64}$/.test(f.sha256),
    );
  if (!ok) throw new Error("invalid speech manifest");
  return m as ModelManifest;
}
