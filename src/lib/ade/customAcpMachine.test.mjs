import test from "node:test";
import assert from "node:assert/strict";
import {
  DIALOG_CLOSED,
  ROW_IDLE,
  canCloseDialog,
  classifyFailure,
  harnessRuntime,
  listPhase,
  reduceDialog,
  reduceRow,
} from "./customAcpMachine.mjs";

test("listPhase maps query flags onto loading, empty, ready, and error", () => {
  assert.equal(listPhase({ isPending: true, isError: false, count: 0 }), "loading");
  assert.equal(listPhase({ isPending: false, isError: true, count: 2 }), "error");
  assert.equal(listPhase({ isPending: false, isError: false, count: 0 }), "empty");
  assert.equal(listPhase({ isPending: false, isError: false, count: 1 }), "ready");
});

test("classifyFailure prefers API codes and falls back to handshake wording", () => {
  assert.equal(classifyFailure({ code: "timeout", message: "ignored" }), "timeout");
  assert.equal(classifyFailure({ code: "protocol" }), "protocol");
  assert.equal(classifyFailure({ code: "missing-binary" }), "missing-binary");
  assert.equal(classifyFailure({ code: "handshake" }), "handshake");
  assert.equal(classifyFailure({ code: "invalid" }), "invalid");
  assert.equal(classifyFailure({ message: '"dsh" is not on PATH.' }), "missing-binary");
  assert.equal(
    classifyFailure({ message: 'The executable "/opt/missing" is not available.' }),
    "missing-binary",
  );
  assert.equal(
    classifyFailure({ message: "Local ACP commands launch without a shell." }),
    "missing-binary",
  );
  assert.equal(
    classifyFailure({ message: "Fixture did not complete the ACP handshake within 15 seconds." }),
    "timeout",
  );
  assert.equal(
    classifyFailure({ message: "Fixture speaks ACP protocol version 99; ADE supports version 1." }),
    "protocol",
  );
  assert.equal(
    classifyFailure({ message: "Fixture exited (code 1) before finishing the ACP handshake." }),
    "handshake",
  );
  assert.equal(
    classifyFailure({ message: "Give the harness a name of 1 to 60 characters." }),
    "invalid",
  );
  assert.equal(classifyFailure(null), "invalid");
});

test("harnessRuntime is ready, missing, or unknown", () => {
  assert.equal(harnessRuntime({ custom: true, installed: true, installMethod: "other" }), "ready");
  assert.equal(
    harnessRuntime({ custom: true, installed: false, installMethod: "missing" }),
    "missing",
  );
  assert.equal(harnessRuntime({ custom: true, installed: false }), "missing");
  assert.equal(harnessRuntime(null), "unknown");
});

test("dialog walks idle editing, validating handshake, fail, retry, saved, and close", () => {
  let state = reduceDialog(DIALOG_CLOSED, { type: "open", mode: "add" });
  assert.deepEqual(state, { phase: "editing", mode: "add" });

  state = reduceDialog(state, { type: "submit" });
  assert.deepEqual(state, { phase: "validating", mode: "add" });
  assert.equal(canCloseDialog(state.phase), false);
  assert.deepEqual(reduceDialog(state, { type: "close" }), state);

  const failed = reduceDialog(state, {
    type: "fail",
    failure: "missing-binary",
    message: '"dsh" is not on PATH.',
  });
  assert.equal(failed.phase, "failed");
  if (failed.phase === "failed") {
    assert.equal(failed.failure, "missing-binary");
    assert.match(failed.message, /not on PATH/);
  }

  const editingAgain = reduceDialog(failed, { type: "retry" });
  assert.deepEqual(editingAgain, { phase: "editing", mode: "add" });

  const validatingAgain = reduceDialog(editingAgain, { type: "submit" });
  const saved = reduceDialog(validatingAgain, { type: "succeed", name: "DeepSeek Harness" });
  assert.deepEqual(saved, { phase: "saved", mode: "add", name: "DeepSeek Harness" });
  assert.equal(canCloseDialog(saved.phase), true);
  assert.deepEqual(reduceDialog(saved, { type: "close" }), DIALOG_CLOSED);
});

test("dialog submit is allowed from a failed handshake so the user can fix and retry", () => {
  const failed = {
    phase: /** @type {const} */ ("failed"),
    mode: /** @type {const} */ ("edit"),
    failure: /** @type {const} */ ("timeout"),
    message: "timed out",
  };
  assert.deepEqual(reduceDialog(failed, { type: "submit" }), {
    phase: "validating",
    mode: "edit",
  });
});

test("dialog ignores events that do not match the current phase", () => {
  const editing = reduceDialog(DIALOG_CLOSED, { type: "open", mode: "edit" });
  assert.deepEqual(
    reduceDialog(editing, { type: "fail", failure: "timeout", message: "no" }),
    editing,
  );
  assert.deepEqual(reduceDialog(editing, { type: "succeed", name: "X" }), editing);
  assert.deepEqual(reduceDialog(editing, { type: "retry" }), editing);
  assert.deepEqual(reduceDialog(DIALOG_CLOSED, { type: "submit" }), DIALOG_CLOSED);
});

test("row walks idle, confirming, removing, removeFailed, and back to idle", () => {
  let row = reduceRow(ROW_IDLE, { type: "askRemove" });
  assert.deepEqual(row, { phase: "confirming" });
  row = reduceRow(row, { type: "cancelRemove" });
  assert.deepEqual(row, ROW_IDLE);

  row = reduceRow(ROW_IDLE, { type: "askRemove" });
  row = reduceRow(row, { type: "confirmRemove" });
  assert.deepEqual(row, { phase: "removing" });
  assert.deepEqual(reduceRow(row, { type: "askRemove" }), row);

  const failed = reduceRow(row, {
    type: "removeFailed",
    message: "Could not remove this harness.",
  });
  assert.deepEqual(failed, {
    phase: "removeFailed",
    message: "Could not remove this harness.",
  });
  const again = reduceRow(failed, { type: "askRemove" });
  assert.equal(again.phase, "confirming");
  assert.deepEqual(reduceRow(row, { type: "removed" }), ROW_IDLE);
});
