// Proves ade/no-empty-error-listener fails on the exact PR #13 mistake, on the
// empty named onPeerGoneError shape from 2b2893c, and accepts handleStreamErrors
// / non-empty handlers.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Linter } from "eslint";
import plugin from "./index.mjs";
import rule from "./no-empty-error-listener.mjs";

const require = createRequire(import.meta.url);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const espree = require(
  require.resolve("espree", { paths: [path.dirname(require.resolve("eslint"))] }),
);

function lint(code) {
  const linter = new Linter({ configType: "flat" });
  return linter.verify(code, {
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      parser: espree,
    },
    plugins: { ade: plugin },
    rules: { "ade/no-empty-error-listener": "error" },
  });
}

// Exact empty listener from PR #13 head cad0bff (before failStdin landed on main).
const PR13_LINE_CAD0BFF = `child.stdin?.on("error", () => {});`;

test("PR #13 cad0bff empty stdin error listener fails the rule", () => {
  const messages = lint(PR13_LINE_CAD0BFF);
  assert.equal(messages.length, 1, JSON.stringify(messages));
  assert.match(messages[0].message, /handleStreamErrors/);
});

// Exact empty named listener shape from 2b2893c's peer-gone-errors.mjs.
const ON_PEER_GONE_EMPTY = `
function onPeerGoneError() {
  // Intentional: peer exit is reported on the close/exit path.
}
emitter?.on?.("error", onPeerGoneError);
`;

test("2b2893c onPeerGoneError empty named listener fails the rule", () => {
  const messages = lint(ON_PEER_GONE_EMPTY);
  assert.equal(messages.length, 1, JSON.stringify(messages));
  assert.match(messages[0].message, /handleStreamErrors/);
});

test("optional and once forms fail once each", () => {
  for (const code of [
    `stream.on("error", () => {});`,
    `stream.once('error', () => {});`,
    `output.on?.("error", () => {});`,
    `ws.on("error", function () {});`,
    `socket.on("error", () => undefined);`,
    `const swallow = () => {}; stream.on("error", swallow);`,
    `function swallow(err) {}\nstream.on("error", swallow);`,
  ]) {
    const messages = lint(code);
    assert.equal(messages.length, 1, `${code} => ${JSON.stringify(messages)}`);
  }
});

test("handleStreamErrors and real handlers pass", () => {
  for (const code of [
    `handleStreamErrors(child.stdin, { onError: (err) => fail(err) });`,
    `stream.on("error", (err) => { console.error(err); });`,
    `function onStdinError(err) { fail(err); }\nstream.on("error", onStdinError);`,
    `stream.on("data", () => {});`,
  ]) {
    assert.deepEqual(lint(code), [], code);
  }
});

test("rule is registered on the ade plugin", () => {
  assert.equal(plugin.rules["no-empty-error-listener"], rule);
  assert.ok(REPO);
});
