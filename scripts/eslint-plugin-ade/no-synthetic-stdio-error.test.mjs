// Proves ade/no-synthetic-stdio-error fails on the exact PR #13 test pattern.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { Linter } from "eslint";
import plugin from "./index.mjs";
import rule from "./no-synthetic-stdio-error.mjs";

const require = createRequire(import.meta.url);
const espree = require(
  require.resolve("espree", { paths: [path.dirname(require.resolve("eslint"))] }),
);

function lint(code, filePath = "src/local/harness-steer.test.mjs") {
  const linter = new Linter({ configType: "flat" });
  return linter.verify(
    code,
    {
      files: ["**/*.mjs"],
      languageOptions: {
        ecmaVersion: 2024,
        sourceType: "module",
        parser: espree,
      },
      plugins: { ade: plugin },
      rules: { "ade/no-synthetic-stdio-error": "error" },
    },
    filePath,
  );
}

const PR13_EMIT = `
    const err = Object.assign(new Error("write EPIPE"), {
      code: "EPIPE",
      errno: -32,
      syscall: "write",
    });
    child.stdin.emit("error", err);
`;

test("PR #13 synthetic stdin.emit('error') fails the rule", () => {
  const messages = lint(PR13_EMIT);
  assert.equal(messages.length, 1, JSON.stringify(messages));
  assert.match(messages[0].message, /piped-child\.test-helper/);
});

test("stdout and stderr forms fail in tests only", () => {
  assert.equal(lint(`child.stdout.emit("error", new Error("x"));`).length, 1);
  assert.equal(lint(`child.stderr.emit('error', err);`).length, 1);
  assert.equal(lint(`child.stdin.emit("data", buf);`).length, 0);
  assert.equal(lint(`child.stdin.emit("error", err);`, "src/local/adapters/pi-rpc.mjs").length, 0);
});

test("rule is registered on the ade plugin", () => {
  assert.equal(plugin.rules["no-synthetic-stdio-error"], rule);
  assert.ok(path);
});
