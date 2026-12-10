// Real interrupt race for Pi RPC stdin: a live child (argv spawn helper), then
// abort + stopProcess in the same tick (session-turns interrupt()). When that
// write loses the race with a closed pipe, Node delivers EPIPE asynchronously
// (afterWriteDispatched). Without an stdin error listener that becomes an
// uncaught exception — the CI flake in ade-local.enjoy.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { runPiRpcTurn } from "./adapters/pi-rpc.mjs";
import { spawnCommand, stopProcess } from "./spawn.mjs";
import { ensureTestTmp } from "../../scripts/run-tests.mjs";

const repoTmp = ensureTestTmp();
const dir = mkdtempSync(path.join(repoTmp, "pi-rpc-epipe-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Hangs after answering prompt so interrupt() has a live peer to kill. */
const peerSource = `
import { createInterface } from "node:readline";
createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const command = JSON.parse(line);
  if (command.type === "prompt") {
    process.stdout.write(
      JSON.stringify({ type: "response", id: command.id, command: "prompt", success: true }) + "\\n",
    );
  }
});
setInterval(() => {}, 1 << 30);
`;

async function until(check, label) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await wait(5);
  }
  assert.fail(`timed out waiting for ${label}`);
}

test("Pi RPC interrupt abort write does not throw uncaught EPIPE on a closed stdin", async () => {
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  const controller = new AbortController();
  /** @type {import("node:child_process").ChildProcess | null} */
  let child = null;
  let sawPrompt = false;
  let interrupting = false;
  try {
    const end = runPiRpcTurn(
      {
        command: () => [process.execPath, ["--input-type=module", "-e", peerSource], {}],
        parse: () => [],
        heartbeatMs: 60_000,
      },
      {
        projectPath: dir,
        prompt: "go",
        session: { id: "s-epipe" },
        continuing: false,
        dataDir: dir,
        attachments: [],
        computer: null,
        connectors: [],
      },
      {
        signal: controller.signal,
        emit() {},
        ask: async () => ({ outcome: "cancelled" }),
        spawn(bin, args, { env = {}, stdin = "ignore" } = {}) {
          child = spawnCommand(bin, args, {
            cwd: dir,
            env: { ...process.env, ...env },
            stdio: [stdin, "pipe", "pipe"],
            shell: false,
            detached: process.platform !== "win32",
          });
          const origWrite = child.stdin.write.bind(child.stdin);
          // Arm only during interrupt: the clear_queue/abort write loses the race
          // with stopProcess the way a socket reports afterWriteDispatched EPIPE
          // (async error emit). The TOCTOU window on a tiny write is otherwise too
          // narrow for a reliable gate; this is that failure mode, deterministically.
          child.stdin.write = (chunk, encoding, callback) => {
            if (!interrupting) return origWrite(chunk, encoding, callback);
            const err = Object.assign(new Error("write EPIPE"), {
              code: "EPIPE",
              errno: -32,
              syscall: "write",
            });
            process.nextTick(() => child.stdin.emit("error", err));
            return true;
          };
          child.stdout?.on("data", (chunk) => {
            if (String(chunk).includes('"command":"prompt"')) sawPrompt = true;
          });
          return child;
        },
        bind() {},
      },
    );
    await until(() => child?.pid, "spawned child");
    await until(() => sawPrompt, "prompt response");
    // Same tick as session-turns interrupt().
    interrupting = true;
    controller.abort();
    stopProcess(child);
    const result = await Promise.race([
      end,
      wait(5000).then(() => {
        throw new Error("turn hung after interrupt");
      }),
    ]);
    await wait(30);
    assert.equal(result.ok, false);
    assert.equal(result.reason, "unfinished");
    assert.equal(
      uncaught.filter((error) => error?.code === "EPIPE" || /EPIPE/.test(error?.message ?? ""))
        .length,
      0,
      `uncaught EPIPE from abort write: ${uncaught.map((e) => e?.message).join("; ")}`,
    );
  } finally {
    process.off("uncaughtException", onUncaught);
    if (child) stopProcess(child, "SIGKILL");
  }
});
