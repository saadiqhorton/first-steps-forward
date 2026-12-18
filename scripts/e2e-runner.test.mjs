import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { childExitCode, run, suiteExitCode } from "./run-e2e.mjs";

const source = (name) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");

test("E2E runner treats a missing subprocess exit status as failure", () => {
  assert.equal(childExitCode(null), 1);
  assert.equal(suiteExitCode([0, null]), 1);
  assert.equal(suiteExitCode([0, 9]), 9);
  assert.equal(suiteExitCode([0, 0]), 0);
});

test("E2E subprocesses preserve argv and never request a shell", async () => {
  const args = ["e2e", "run", "--config", "e2e.config.ts", "charter with spaces"];
  const status = await run("npx", args, {}, (command, actualArgs, options) => {
    assert.equal(command, "npx");
    assert.deepEqual(actualArgs, args);
    assert.equal(options.shell, false);
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("close", null));
    return child;
  });
  assert.equal(status, 1);
});

test("bug-bash runner delegates argv arrays to the shared spawn helper", () => {
  const script = source("./run-bugbash.mjs");
  assert.match(script, /import \{ spawnCommand \} from ["']\.\.\/src\/local\/spawn\.mjs["']/);
  assert.match(script, /spawnCommand\(/);
  assert.match(script, /child\.once\(["']error["'], \(error\) => finish\(null, error\)\)/);
  assert.match(script, /const finish = \(code, error\) =>/);
  assert.match(script, /rmSync\(fixture\.dir, \{ recursive: true, force: true \}\)/);
  assert.doesNotMatch(script, /shell\s*:/);
});
