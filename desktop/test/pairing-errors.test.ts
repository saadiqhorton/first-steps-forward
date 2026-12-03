import assert from "node:assert/strict";
import test from "node:test";
import { failureFor, rateLimitMessage } from "../main/pairing/errors.ts";

test("status codes map to the words the password step shows", () => {
  assert.equal(failureFor(200, {}), null);
  assert.equal(failureFor(204, null), null);
  assert.deepEqual([failureFor(401, {})?.kind, failureFor(401, {})?.message], ["wrong-password", "Wrong password."]);
  assert.equal(failureFor(404, {})?.kind, "pairing-off");
  assert.equal(failureFor(404, {})?.message, "Pairing is off on that computer. Run `ade password` on it first.");
  const limited = failureFor(429, { retryAfter: 120 });
  assert.deepEqual([limited?.kind, limited?.message, limited?.retryAfter], ["rate-limit", "Too many tries. Try again in 2 minutes.", 120]);
  assert.equal(failureFor(429, {})?.message, "Too many tries. Try again in 1 minute."); // no number: a minute
  assert.equal(failureFor(400, { error: "Pairing needs the encrypted connection." })?.message, "The server said: Pairing needs the encrypted connection.");
  assert.equal(failureFor(500, null)?.message, "The server answered with HTTP 500.");
});

test("minutes round up and never say zero", () => {
  assert.equal(rateLimitMessage(1), "Too many tries. Try again in 1 minute.");
  assert.equal(rateLimitMessage(61), "Too many tries. Try again in 2 minutes.");
  assert.equal(rateLimitMessage(3600), "Too many tries. Try again in 60 minutes.");
});
