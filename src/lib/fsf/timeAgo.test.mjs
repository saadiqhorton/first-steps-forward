import test from "node:test";
import assert from "node:assert/strict";
import { timeAgo, plainPreview } from "./timeAgo.mjs";

test("timeAgo uses just now and shared units", () => {
  const now = 1_000_000;
  assert.equal(timeAgo(now, now - 10_000), "just now");
  assert.equal(timeAgo(now, now - 120_000), "2m ago");
  assert.equal(timeAgo(now, now - 3_600_000), "1h ago");
  assert.equal(timeAgo(now, now - 2 * 86_400_000), "2d ago");
  assert.equal(timeAgo(0, now), "");
  assert.equal(timeAgo(now), "");
});

test("plainPreview strips a single line of Markdown markers", () => {
  assert.equal(plainPreview("Start with the **README** in demo"), "Start with the README in demo");
  assert.equal(plainPreview("use `npm test`"), "use npm test");
});
