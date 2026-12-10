// Pi RPC mode (`pi --mode rpc`): JSONL commands on stdin, events on stdout.
// Official docs: https://docs.pi.dev/latest/rpc and https://docs.pi.dev/latest/rpc-commands
// Steering is a `steer` command delivered after in-flight tools, before the next LLM call.
import { promises as fsp } from "node:fs";
import { STEER_NATIVE, steerNote } from "../harness-delivery.mjs";
import { ignorePeerGoneErrors } from "../peer-gone-errors.mjs";
import { lines, startTurnHeartbeat, exited } from "./kit.mjs";
import { lingerThenKill } from "../spawn.mjs";

async function rpcImages(attachments = []) {
  const images = [];
  for (const file of attachments) {
    if (file?.kind !== "image" || !file.path) continue;
    const data = await fsp.readFile(file.path);
    images.push({
      type: "image",
      data: data.toString("base64"),
      mimeType: file.mime || "image/png",
    });
  }
  return images;
}

/**
 * Drive one ADE turn over Pi RPC. The process is one turn: prompt, optional
 * steers, then wait for `agent_settled` (or exit). Follow-ups ADE owns stay
 * in ADE's queue so they remain editable until they go out.
 * @param {{ parse: Function, keepLog?: Function, heartbeatMs?: number, command: Function, prepare?: Function }} spec
 * @param {import("./kit.mjs").TurnInput} input
 * @param {import("./kit.mjs").TurnIO} io
 * @returns {Promise<import("./kit.mjs").TurnEnd>}
 */
export async function runPiRpcTurn(spec, input, io) {
  await spec.prepare?.(input);
  const [bin, args, env = {}] = spec.command(input);
  const child = io.spawn(bin, args, { env, stdin: "pipe" });
  let nextId = 1;
  /** @type {Map<string, { resolve: (value: any) => void, reject: (error: Error) => void }>} */
  const pending = new Map();
  let fatal = false;
  let settled = false;
  let finished = false;
  /** @type {(value?: unknown) => void} */
  let markSettled = () => {};
  const settledAt = new Promise((resolve) => {
    markSettled = resolve;
  });
  const turn = {};
  const beat = startTurnHeartbeat(child, io.emit, spec.heartbeatMs, io.signal);
  // Same stance as ACP createRpc: interrupt+stopProcess can race abort writes
  // into a closed pipe (EPIPE). Exit rejects pending waiters.
  ignorePeerGoneErrors(child.stdin);

  const pipeClosed = (error) =>
    error?.code === "EPIPE" ||
    error?.code === "ERR_STREAM_DESTROYED" ||
    error?.code === "ECONNRESET";

  // interrupt() aborts the turn and stopProcess()s the child in the same tick.
  // abortPi's clear_queue/abort writes then race a closed pipe. ACP's createRpc
  // attaches an output error listener so the write does not become an uncaught
  // exception; here every stdin error rejects pending waiters (pipe-closed →
  // "Pi RPC process exited.", anything else also emitted on the turn).
  const failStdin = (error) => {
    finished = true;
    const text = pipeClosed(error)
      ? "Pi RPC process exited."
      : error instanceof Error
        ? error.message
        : String(error);
    for (const waiter of pending.values()) waiter.reject(new Error(text));
    pending.clear();
    markSettled();
    if (!pipeClosed(error) && !io.signal.aborted && !settled) io.emit({ type: "error", text });
  };
  child.stdin?.on("error", failStdin);

  const send = (record) => {
    const id = record.id ?? `ade-${nextId++}`;
    const payload = { ...record, id };
    return new Promise((resolve, reject) => {
      if (finished || !child.stdin || child.stdin.writable === false) {
        reject(new Error("Pi RPC process exited."));
        return;
      }
      pending.set(id, { resolve, reject });
      try {
        child.stdin.write(`${JSON.stringify(payload)}\n`, (error) => {
          if (!error || !pending.has(id)) return;
          pending.delete(id);
          reject(
            new Error(
              pipeClosed(error) ? "Pi RPC process exited." : error.message || String(error),
            ),
          );
          if (!pipeClosed(error) && !io.signal.aborted && !settled)
            io.emit({ type: "error", text: error.message || String(error) });
        });
      } catch (error) {
        pending.delete(id);
        reject(
          new Error(pipeClosed(error) ? "Pi RPC process exited." : error.message || String(error)),
        );
        if (!pipeClosed(error) && !io.signal.aborted && !settled)
          io.emit({ type: "error", text: error.message || String(error) });
      }
    });
  };

  const forward = (events) => {
    for (const event of events ?? []) {
      if (event.type === "error" && event.fatal) fatal = true;
      io.emit(event);
    }
  };

  const receive = (line) => {
    beat.saw();
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      io.emit({ type: "log", line });
      try {
        forward(spec.parse(line, turn));
      } catch {
        /* skipped */
      }
      return;
    }
    if (event?.type === "response" && event.id != null && pending.has(String(event.id))) {
      const waiter = pending.get(String(event.id));
      pending.delete(String(event.id));
      waiter?.resolve(event);
      return;
    }
    if (event?.type === "agent_settled") {
      settled = true;
      markSettled();
    }
    if (spec.keepLog?.(line, turn) !== false) io.emit({ type: "log", line });
    try {
      forward(spec.parse(line, turn));
    } catch {
      /* a bad record is skipped, not a thrown turn */
    }
  };

  const stdout = lines(receive);
  const stderr = lines((line) => {
    beat.saw();
    io.emit({ type: "log", line });
    forward(spec.stderr?.(line));
  });
  child.stdout?.on("data", (chunk) => {
    beat.saw();
    stdout.push(chunk);
  });
  child.stderr?.on("data", (chunk) => {
    beat.saw();
    stderr.push(chunk);
  });
  const exit = exited(child);
  void exit.then(() => {
    finished = true;
    for (const waiter of pending.values()) waiter.reject(new Error("Pi RPC process exited."));
    pending.clear();
    markSettled();
  });

  io.bind?.({
    steer: STEER_NATIVE,
    note: steerNote(STEER_NATIVE),
    async sendSteer(prompt, attachments = []) {
      const images = await rpcImages(attachments);
      const response = await send({
        type: "steer",
        message: prompt,
        ...(images.length ? { images } : {}),
      });
      if (response?.success === false)
        return {
          ok: false,
          reason: typeof response.error === "string" ? response.error : "Pi rejected the steer.",
        };
      return { ok: true };
    },
  });

  const abortPi = async () => {
    try {
      await send({ type: "clear_queue" });
    } catch {}
    try {
      await send({ type: "abort" });
    } catch {}
  };
  io.signal.addEventListener(
    "abort",
    () => {
      void abortPi();
    },
    { once: true },
  );

  try {
    const images = await rpcImages(input.attachments);
    const response = await send({
      type: "prompt",
      message: input.prompt,
      ...(images.length ? { images } : {}),
    });
    if (response?.success === false) {
      const text =
        (typeof response.error === "string" && response.error) || "Pi rejected the prompt.";
      io.emit({ type: "error", text, fatal: true });
      fatal = true;
    }
    await Promise.race([settledAt, exit]);
  } catch (error) {
    if (!io.signal.aborted && !settled)
      io.emit({
        type: "error",
        text: error instanceof Error ? error.message : String(error),
      });
  }

  beat.stop();
  stdout.flush();
  stderr.flush();
  child.stdin?.end();
  const cancelLinger = lingerThenKill(child, { termMs: io.signal.aborted || settled ? 0 : 3000 });
  const result = await exit;
  cancelLinger();
  if (result.error) {
    io.emit({ type: "error", text: `${bin} failed to start: ${result.error.message}` });
    return { ok: false, reason: "spawn" };
  }
  if (io.signal.aborted) return { ok: false, reason: "unfinished" };
  if (fatal) return { ok: false, reason: "reported" };
  if (result.code === 0 || settled) return { ok: true };
  return { ok: false, reason: "exit", exit: { code: result.code, signal: result.signal } };
}
