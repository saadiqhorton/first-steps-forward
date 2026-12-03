import assert from "node:assert/strict";
import test from "node:test";
import { RateLimiter } from "../shared/rate-limit.ts";

test("at most 3 per 10 seconds per view, then allowed again", () => {
  let t = 0;
  const limiter = new RateLimiter(3, 10_000, () => t);
  assert.deepEqual([1, 2, 3, 4, 5].map(() => limiter.allow(7)), [true, true, true, false, false]);
  assert.equal(limiter.allow(8), true, "another view has its own budget");
  t = 9_999;
  assert.equal(limiter.allow(7), false);
  t = 10_001;
  assert.equal(limiter.allow(7), true);
  limiter.forget(7);
  assert.equal(limiter.allow(7), true);
});
