// Real child processes with piped stdio for adapter/RPC tests. Prefer this over
// PassThrough mocks when the behavior under test is a pipe race (EPIPE, close,
// backpressure). Synthetic `child.stdin.emit("error", ...)` is lint-forbidden.
import { once } from "node:events";
import { spawnCommand } from "./spawn.mjs";

/**
 * Spawn `node` with an argv array and piped stdio (no shell).
 * @param {string[]} nodeArgs args after the node binary (e.g. ["-e", script])
 * @param {import("node:child_process").SpawnOptions} [options]
 */
export function spawnPipedNode(nodeArgs, options = {}) {
  return spawnCommand(process.execPath, nodeArgs, {
    stdio: ["pipe", "pipe", "pipe"],
    ...options,
  });
}

/**
 * Module script (`--input-type=module`) with piped stdio.
 * @param {string} source
 * @param {import("node:child_process").SpawnOptions} [options]
 */
export function spawnPipedModule(source, options = {}) {
  return spawnPipedNode(["--input-type=module", "-e", source], options);
}

/**
 * Keep writing large chunks until backpressure or the stream dies. Pair with
 * killForStdinEpipe so a real EPIPE fires (small writes can finish before kill).
 * @param {import("node:stream").Writable | null | undefined} stdin
 */
export function floodStdin(stdin) {
  if (!stdin) return () => {};
  const chunk = Buffer.alloc(64 * 1024, 0x78);
  let stopped = false;
  const pump = () => {
    if (stopped || stdin.destroyed || stdin.writableEnded) return;
    while (stdin.write(chunk)) {
      /* fill until backpressure or error */
    }
    stdin.once("drain", pump);
  };
  pump();
  return () => {
    stopped = true;
  };
}

/**
 * SIGKILL the child and wait for exit so a follow-up stdin write hits a real
 * closed pipe (EPIPE), not a synthetic EventEmitter error.
 * @param {import("node:child_process").ChildProcess} child
 */
export async function killForStdinEpipe(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGKILL");
  await once(child, "exit");
}
