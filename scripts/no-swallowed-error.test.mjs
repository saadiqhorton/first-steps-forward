import test from "node:test";
import assert from "node:assert/strict";
import { RuleTester } from "eslint";
import rule, { MESSAGE, isNoOpFunction } from "../eslint/no-swallowed-error.mjs";

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2024, sourceType: "module" },
});

test("isNoOpFunction recognizes empty and undefined bodies", () => {
  const emptyArrow = {
    type: "ArrowFunctionExpression",
    body: { type: "BlockStatement", body: [] },
  };
  const undefArrow = {
    type: "ArrowFunctionExpression",
    body: { type: "Identifier", name: "undefined" },
  };
  const valueArrow = { type: "ArrowFunctionExpression", body: { type: "Literal", value: null } };
  assert.equal(isNoOpFunction(emptyArrow), true);
  assert.equal(isNoOpFunction(undefArrow), true);
  assert.equal(isNoOpFunction(valueArrow), false);
});

test("ade/no-swallowed-error rejects empty error listeners, empty catches, and no-op promise catches", () => {
  tester.run("no-swallowed-error", rule, {
    valid: [
      "stream.on('error', (error) => { reject(error); });",
      "stream.once('error', function (error) { console.error(error); });",
      "promise.catch((error) => { console.warn('save failed', error); });",
      "promise.catch((error) => void console.error(error));",
      "promise.catch(() => null);",
      "promise.catch(() => false);",
      "try { work(); } catch (error) { throw error; }",
      "try { work(); } catch (error) { console.error(error); }",
      // Named no-op on promise.catch is outside the required patterns.
      "const noop = () => {}; promise.catch(noop);",
      // Inner binding shadows an outer no-op with a real handler.
      "const noop = () => {}; function start(stream) { const noop = (error) => { reject(error); }; stream.on('error', noop); }",
    ],
    invalid: [
      {
        code: `child.stdin?.on("error", () => {});`,
        errors: [{ message: MESSAGE }],
      },
      {
        code: `stream.on('error', () => {});`,
        errors: [{ message: MESSAGE }],
      },
      {
        code: `stream.once('error', function () {});`,
        errors: [{ message: MESSAGE }],
      },
      {
        code: `const noop = () => {}; stream.on('error', noop);`,
        errors: [{ message: MESSAGE }],
      },
      {
        code: `const noop = () => {}; function start(stream) { stream.on('error', noop); }`,
        errors: [{ message: MESSAGE }],
      },
      {
        code: `try { work(); } catch {}`,
        errors: [{ message: MESSAGE }],
      },
      {
        code: `try { work(); } catch (e) {}`,
        errors: [{ message: MESSAGE }],
      },
      {
        code: `promise.catch(() => {});`,
        errors: [{ message: MESSAGE }],
      },
      {
        code: `promise.catch(() => undefined);`,
        errors: [{ message: MESSAGE }],
      },
      {
        code: `promise.catch(() => void 0);`,
        errors: [{ message: MESSAGE }],
      },
      {
        code: `promise.catch(function () {});`,
        errors: [{ message: MESSAGE }],
      },
    ],
  });
});
