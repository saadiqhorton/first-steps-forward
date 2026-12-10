// Real interrupt race for Pi RPC stdin: a live child (argv spawn helper), then
// abort + stopProcess while stdin is under write load. When that write loses
// the race with a closed pipe, Node delivers EPIPE. Without an stdin error
// listener that becomes an uncaught exception — the CI flake in
// ade-local.enjoy.test.mjs. Do not synthesize the failure with
// child.stdin.emit("error") (lint-forbidden); flood + kill is the race.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { runPiRpcTurn } from "./adapters/pi-rpc.mjs";
import { floodStdin, killForStdinEpipe, spawnPipedModule } from "./piped-child.test-helper.mjs";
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
setInterval(() => {}, 1000);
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
  let stopFlood = () => {};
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
        spawn() {
          child = spawnPipedModule(peerSource, { cwd: dir });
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
    // Flood then abort+kill: small clear_queue/abort writes alone can finish
    // before kill and leave this green without failStdin.
    stopFlood = floodStdin(child.stdin);
    controller.abort();
    await killForStdinEpipe(child);
    const result = await Promise.race([
      end,
      wait(5000).then(() => {
        throw new Error("turn hung after interrupt");
      }),
    ]);
    await wait(100);
    assert.equal(result.ok, false);
    assert.equal(result.reason, "unfinished");
    assert.equal(
      uncaught.filter((error) => error?.code === "EPIPE" || /EPIPE/.test(error?.message ?? ""))
        .length,
      0,
      `uncaught EPIPE from abort write: ${uncaught.map((e) => e?.message).join("; ")}`,
    );
  } finally {
    stopFlood();
    process.off("uncaughtException", onUncaught);
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
  }
});
