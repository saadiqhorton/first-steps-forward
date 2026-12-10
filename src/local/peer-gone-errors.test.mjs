// Real EPIPE race + unit routing for non-peer-gone codes through onError.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { once } from "node:events";
import { handleStreamErrors, isPeerGoneError, PEER_GONE_CODES } from "./peer-gone-errors.mjs";
import { runCommand, spawnCommand } from "./spawn.mjs";

function flood(stdin) {
  const chunk = Buffer.alloc(64 * 1024, 0x78);
  const pump = () => {
    if (stdin.destroyed || stdin.writableEnded) return;
    while (stdin.write(chunk)) {
      /* fill until backpressure or error */
    }
    stdin.once("drain", pump);
  };
  pump();
}

test("PEER_GONE_CODES and isPeerGoneError cover only peer-gone codes", () => {
  assert.equal(PEER_GONE_CODES.has("EPIPE"), true);
  assert.equal(PEER_GONE_CODES.has("ECONNRESET"), true);
  assert.equal(PEER_GONE_CODES.has("ERR_STREAM_DESTROYED"), true);
  assert.equal(isPeerGoneError({ code: "EPIPE" }), true);
  assert.equal(isPeerGoneError({ code: "ERR_SOMETHING" }), false);
  assert.equal(isPeerGoneError(new Error("no code")), false);
});

test("handleStreamErrors requires onError", () => {
  assert.throws(() => handleStreamErrors(new EventEmitter(), /** @type {any} */ ({})), {
    name: "TypeError",
    message: /onError/,
  });
});

test("handleStreamErrors ignores EPIPE and forwards non-peer-gone to onError", () => {
  const emitter = new EventEmitter();
  /** @type {unknown[]} */
  const seen = [];
  handleStreamErrors(emitter, { onError: (error) => seen.push(error) });

  const pipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
  emitter.emit("error", pipe);
  assert.deepEqual(seen, []);

  const other = Object.assign(new Error("boom"), { code: "ERR_SOMETHING" });
  emitter.emit("error", other);
  assert.equal(seen.length, 1);
  assert.equal(seen[0], other);
});

test("handleStreamErrors keeps a real stdin EPIPE from becoming uncaught", async () => {
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  try {
    const child = spawnCommand(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: ["pipe", "ignore", "ignore"],
    });
    handleStreamErrors(child.stdin, {
      onError: (error) => {
        throw error;
      },
    });
    flood(child.stdin);
    await new Promise((resolve) => setTimeout(resolve, 30));
    child.kill("SIGKILL");
    await once(child, "exit");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(
      uncaught.filter((error) => error?.code === "EPIPE" || /EPIPE/.test(error?.message ?? ""))
        .length,
      0,
      `uncaught EPIPE: ${uncaught.map((e) => e.message).join("; ")}`,
    );
  } finally {
    process.off("uncaughtException", onUncaught);
  }
});

test("without handleStreamErrors a real stdin EPIPE aborts the process", async () => {
  const result = await runCommand(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
      import { spawn } from "node:child_process";
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        stdio: ["pipe", "ignore", "ignore"],
      });
      const chunk = Buffer.alloc(64 * 1024, 0x78);
      const pump = () => {
        if (child.stdin.destroyed || child.stdin.writableEnded) return;
        while (child.stdin.write(chunk)) {}
        child.stdin.once("drain", pump);
      };
      pump();
      setTimeout(() => child.kill("SIGKILL"), 30);
      setTimeout(() => process.exit(0), 5000);
      `,
    ],
    { timeout: 10_000 },
  );
  assert.notEqual(result.code, 0, "child must exit non-zero on uncaught EPIPE");
  assert.match(
    `${result.stdout}\n${result.stderr}`,
    /EPIPE/,
    `output should mention EPIPE, got stderr=${result.stderr.slice(0, 400)}`,
  );
});
