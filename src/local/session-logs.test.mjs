import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createSessionLogs } from "./session-logs.mjs";

test("session logs append as private JSONL and compact to the latest 500 records", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "ade-session-logs-test-"));
  const directory = path.join(home, "session-logs");
  const logs = createSessionLogs(directory);
  try {
    for (let i = 0; i < 1001; i++) await logs.append("session-1", `line ${i}`);
    const result = await logs.read("session-1", 500);
    assert.equal(result.reset, true);
    assert.equal(result.lines.length, 500);
    assert.equal(result.lines[0].n, 502);
    assert.equal(result.lines.at(-1).text, "line 1000");
    assert.equal(result.next, 1001);
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    const file = path.join(directory, "session-1.jsonl");
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal((await readFile(file, "utf8")).trim().split("\n").length, 500);
    assert.deepEqual(await readdir(directory), ["session-1.jsonl"]);
    await logs.append("session-1", "after compaction");
    assert.equal((await logs.read("session-1", 1001)).lines[0].text, "after compaction");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("legacy session logs migrate to JSONL and stay out of the workspace object", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "ade-session-log-migration-"));
  const logs = createSessionLogs(path.join(home, "session-logs"));
  try {
    const sessions = [{ id: "session-2", logs: ["old one", "old two"] }];
    assert.equal(await logs.migrate(sessions), true);
    assert.equal("logs" in sessions[0], false);
    assert.deepEqual(
      (await logs.read("session-2")).lines.map((item) => item.text),
      ["old one", "old two"],
    );
    delete sessions[0].logs;
    assert.equal(await logs.migrate(sessions), false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("a corrupt JSONL line is skipped so the rest of the log still loads", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "ade-session-logs-corrupt-"));
  const directory = path.join(home, "session-logs");
  const logs = createSessionLogs(directory);
  try {
    await logs.append("s1", "good-1");
    const file = path.join(directory, "s1.jsonl");
    const { writeFile, readFile } = await import("node:fs/promises");
    const prior = await readFile(file, "utf8");
    await writeFile(file, `${prior}NOT-JSON\n{"n":2,"text":"good-2"}\n   \n`);
    const fresh = createSessionLogs(directory);
    const result = await fresh.read("s1");
    assert.deepEqual(
      result.lines.map((item) => item.text),
      ["good-1", "good-2"],
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("leftover session.logs still migrate when JSONL already has records", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "ade-session-log-leftover-"));
  const logs = createSessionLogs(path.join(home, "session-logs"));
  try {
    await logs.append("session-3", "heartbeat");
    const sessions = [{ id: "session-3", logs: ["Context manifest: 1 candidate files"] }];
    assert.equal(await logs.migrate(sessions), true);
    assert.equal("logs" in sessions[0], false);
    assert.deepEqual(
      (await logs.read("session-3")).lines.map((item) => item.text),
      ["heartbeat", "Context manifest: 1 candidate files"],
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("append after a rejecting write does not crash Node with an unhandled rejection", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "ade-session-logs-unhandled-"));
  const logs = createSessionLogs(path.join(home, "session-logs"));
  const rejections = [];
  const onUnhandled = (reason) => rejections.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    await logs.append("s", "ok");
    const file = path.join(home, "session-logs", "s.jsonl");
    const { rm, mkdir } = await import("node:fs/promises");
    await rm(file);
    await mkdir(file);
    const failed = logs.append("s", "next");
    await assert.rejects(failed);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(rejections.length, 0, rejections.map(String).join("; "));
  } finally {
    process.off("unhandledRejection", onUnhandled);
    await rm(home, { recursive: true, force: true });
  }
});
