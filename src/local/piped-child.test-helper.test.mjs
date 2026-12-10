import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { handleStreamErrors } from "./peer-gone-errors.mjs";
import { killForStdinEpipe, spawnPipedModule, spawnPipedNode } from "./piped-child.test-helper.mjs";

test("spawnPipedNode pipes stdio through an argv spawn", async () => {
  const child = spawnPipedNode(["-e", "process.stdout.write('ok'); process.exit(0)"]);
  assert.ok(child.stdin);
  assert.ok(child.stdout);
  assert.ok(child.stderr);
  const [out] = await once(child.stdout, "data");
  assert.equal(String(out), "ok");
  const [code] = await once(child, "exit");
  assert.equal(code, 0);
});

test("killForStdinEpipe closes the pipe so a follow-up write is not uncaught with the helper", async () => {
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  try {
    const child = spawnPipedModule(`setInterval(() => {}, 1000)`);
    handleStreamErrors(child.stdin, {
      onError: (error) => {
        throw error;
      },
    });
    const chunk = Buffer.alloc(64 * 1024, 0x78);
    const pump = () => {
      if (child.stdin.destroyed || child.stdin.writableEnded) return;
      while (child.stdin.write(chunk)) {}
      child.stdin.once("drain", pump);
    };
    pump();
    await killForStdinEpipe(child);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(
      uncaught.filter((error) => error?.code === "EPIPE").length,
      0,
      uncaught.map((e) => e.message).join("; "),
    );
  } finally {
    process.off("uncaughtException", onUncaught);
  }
});
