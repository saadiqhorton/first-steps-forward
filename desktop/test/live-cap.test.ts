import assert from "node:assert/strict";
import test from "node:test";
import { LiveViewCap } from "../main/live-cap.ts";

test("keeps at most `max` live, unloading the least recently used", () => {
  const cap = new LiveViewCap(4);
  for (const id of ["a", "b", "c", "d"]) assert.deepEqual(cap.touch(id), []);
  assert.deepEqual(cap.touch("e"), ["a"]);
  assert.deepEqual(cap.list(), ["b", "c", "d", "e"]);
});

test("touching moves an id to most recent", () => {
  const cap = new LiveViewCap(3);
  ["a", "b", "c"].forEach((id) => cap.touch(id));
  cap.touch("a");
  assert.deepEqual(cap.touch("d"), ["b"]);
  assert.deepEqual(cap.list(), ["c", "a", "d"]);
});

test("the id just touched is never evicted, even with max 1", () => {
  const cap = new LiveViewCap(1);
  cap.touch("a");
  assert.deepEqual(cap.touch("b"), ["a"]);
  assert.equal(cap.has("b"), true);
});

test("delete frees a slot; reopening an unloaded id counts as new", () => {
  const cap = new LiveViewCap(2);
  cap.touch("a");
  cap.touch("b");
  cap.delete("a");
  assert.deepEqual(cap.touch("c"), []);
  assert.deepEqual(cap.touch("a"), ["b"]);
});

test("rejects a bad max", () => {
  assert.throws(() => new LiveViewCap(0));
  assert.throws(() => new LiveViewCap(1.5));
});
