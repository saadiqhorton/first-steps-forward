import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { ignoreSupersededStreamError } from "./stream-close-errors.mjs";

test("ignoreSupersededStreamError requires a reason", () => {
  assert.throws(() => ignoreSupersededStreamError(new EventEmitter(), ""), /reason/);
  assert.throws(() => ignoreSupersededStreamError(new EventEmitter(), "short"), /reason/);
});

test("ignoreSupersededStreamError keeps peer-gone errors from becoming uncaught", () => {
  const stream = new EventEmitter();
  ignoreSupersededStreamError(stream, "close path reports the real failure");
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);
  try {
    // synthetic-error: unit-testing the listener; a real pipe is not under test here
    stream.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
  } finally {
    process.off("uncaughtException", onUncaught);
  }
  assert.equal(uncaught.length, 0);
});
