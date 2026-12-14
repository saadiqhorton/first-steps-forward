import assert from "node:assert/strict";
import test from "node:test";
import { isFixOpening, isFixSentNotice } from "./fixPrompt.mjs";

test("the fix follow-up is recognised under both the old ADE and the new FSF name", () => {
  for (const name of ["ADE", "FSF"]) {
    assert.ok(isFixOpening(`${name} ran its checks and some failed. Fix them.`), name);
    assert.ok(isFixOpening(`${name} ran the checks. Lint failed`), name);
    assert.ok(
      isFixSentNotice(`${name} sent the failing lint output to the agent (attempt 1 of 2)`),
      name,
    );
  }
});

test("other text is not taken for a fix follow-up", () => {
  assert.equal(isFixOpening("Please run its checks"), false);
  assert.equal(isFixOpening("XYZ ran its checks"), false);
  assert.equal(isFixSentNotice("They sent the failing output"), false);
  assert.equal(isFixSentNotice(undefined), false);
});
