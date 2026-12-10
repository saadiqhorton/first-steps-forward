// Real EPIPE race: keep writing while the peer is killed. Without
// ignorePeerGoneErrors that becomes an uncaught exception (PR #13 class).
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { ignorePeerGoneErrors } from "./peer-gone-errors.mjs";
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

test("ignorePeerGoneErrors keeps a real stdin EPIPE from becoming uncaught", async () => {
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  try {
    const child = spawnCommand(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: ["pipe", "ignore", "ignore"],
    });
    ignorePeerGoneErrors(child.stdin);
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

test("without ignorePeerGoneErrors a real stdin EPIPE aborts the process", async () => {
  // Run in a child: node:test treats in-process uncaughtException as a hard failure
  // before asserts run. The child must exit non-zero and print EPIPE.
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
