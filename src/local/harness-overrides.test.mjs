import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const home = mkdtempSync(path.join(os.tmpdir(), "ade-harness-overrides-home-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
test.after(() => rmSync(home, { recursive: true, force: true }));

const { createHarnessOverridesStore, HarnessOverrideError } =
  await import("./harness-overrides.mjs");

function tempDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ade-harness-overrides-"));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("built-in command overrides persist privately and can be cleared", async () => {
  const { dir, done } = tempDir();
  try {
    const store = createHarnessOverridesStore({ dataDir: dir });
    const saved = await store.save("codex", {
      updateArgv: ["echo", "overridden"],
      installArgv: ["npm", "install", "-g", "@openai/codex"],
    });
    assert.deepEqual(saved.updateArgv, ["echo", "overridden"]);
    const file = path.join(dir, "harness-overrides.json");
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual((await store.get("codex")).updateArgv, ["echo", "overridden"]);
    await store.save("codex", { updateArgv: [], installArgv: [] });
    assert.equal(await store.get("codex"), null);
  } finally {
    done();
  }
});

test("custom ACP ids cannot use the built-in override store", async () => {
  const { dir, done } = tempDir();
  try {
    const store = createHarnessOverridesStore({ dataDir: dir });
    await assert.rejects(
      () => store.save("custom-deepseek", { updateArgv: ["echo", "no"] }),
      (error) => error instanceof HarnessOverrideError && error.status === 404,
    );
  } finally {
    done();
  }
});
