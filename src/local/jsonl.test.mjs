import test from "node:test";
import assert from "node:assert/strict";
import { JSONL_MAX_LINE, jsonObject, lines } from "./jsonl.mjs";

test("jsonObject skips null, arrays, primitives, and truncated JSON", () => {
  assert.equal(jsonObject("null"), null);
  assert.equal(jsonObject("[]"), null);
  assert.equal(jsonObject("1"), null);
  assert.equal(jsonObject("{"), null);
  assert.equal(jsonObject("not json"), null);
  assert.deepEqual(jsonObject('{"type":"text"}'), { type: "text" });
});

test("lines drops an unterminated record over 8 MiB and flushes the last line", () => {
  const got = [];
  const dropped = [];
  const stream = lines((line) => got.push(line), {
    maxLine: JSONL_MAX_LINE,
    onDropped: (length) => dropped.push(length),
  });
  stream.push("x".repeat(JSONL_MAX_LINE + 100));
  assert.deepEqual(dropped, [JSONL_MAX_LINE + 100]);
  assert.deepEqual(got, []);
  stream.push('\n{"ok":true}');
  stream.flush();
  assert.deepEqual(got, ['{"ok":true}']);
});
