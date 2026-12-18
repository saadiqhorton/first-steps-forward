import assert from "node:assert/strict";
import { test } from "node:test";
import { stagedManifest } from "./package.mjs";

test("the staged npm manifest points users to the repository and issue tracker", () => {
  const { repository, homepage, bugs, author } = stagedManifest({ version: "1.0.0" }, {}, {});
  assert.deepEqual(repository, {
    type: "git",
    url: "git+https://github.com/saadiqhorton/first-steps-forward.git",
  });
  assert.equal(homepage, "https://github.com/saadiqhorton/first-steps-forward#readme");
  assert.deepEqual(bugs, { url: "https://github.com/saadiqhorton/first-steps-forward/issues" });
  assert.equal(author, "Saadiq Horton");
});
