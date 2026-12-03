// Messages between the main process and the speech utility process.
export type ToWorker =
  | { t: "init"; dir: string; threads: number }
  | { t: "begin"; id: number }
  | { t: "audio"; id: number; samples: Float32Array }
  | { t: "end"; id: number }
  | { t: "abort"; id: number };

export type FromWorker =
  | { t: "ready" }
  | { t: "fatal"; message: string }
  | { t: "partial"; id: number; text: string }
  | { t: "final"; id: number; text: string }
  | { t: "ended"; id: number }
  | { t: "error"; id: number; message: string };
