// Ban empty 'error' listeners (`x.on("error", () => {})`). Peer-gone write
// errors belong in ignorePeerGoneErrors (src/local/peer-gone-errors.mjs).

const LISTEN = new Set(["on", "once", "addListener"]);

function eventName(node) {
  const arg = node.arguments[0];
  if (!arg) return null;
  if (arg.type === "Literal" && typeof arg.value === "string") return arg.value;
  if (arg.type === "TemplateLiteral" && arg.expressions.length === 0 && arg.quasis.length === 1)
    return arg.quasis[0].value.cooked;
  return null;
}

function isEmptyHandler(node) {
  if (!node) return false;
  if (node.type !== "ArrowFunctionExpression" && node.type !== "FunctionExpression") return false;
  if (node.params.length > 0) return false;
  if (node.body?.type === "BlockStatement") return node.body.body.length === 0;
  // `() => undefined` / `() => null` also swallow every error.
  return (
    node.body?.type === "Identifier" &&
    (node.body.name === "undefined" || node.body.name === "null")
  );
}

function propertyName(node) {
  if (!node) return null;
  if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") {
    if (node.computed) {
      if (node.property.type === "Literal" && typeof node.property.value === "string")
        return node.property.value;
      return null;
    }
    return node.property.type === "Identifier" ? node.property.name : null;
  }
  if (node.type === "ChainExpression") return propertyName(node.expression);
  return null;
}

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow empty error listeners; use ignorePeerGoneErrors from src/local/peer-gone-errors.mjs",
    },
    schema: [],
    messages: {
      empty:
        "Empty error listener swallows every failure. Use ignorePeerGoneErrors() from src/local/peer-gone-errors.mjs (or handle the error).",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        // Optional forms (`a?.on(...)`, `a.on?.(...)`) are still CallExpression;
        // do not also visit ChainExpression or the same call is reported twice.
        if (!LISTEN.has(propertyName(node.callee))) return;
        if (eventName(node) !== "error") return;
        if (!isEmptyHandler(node.arguments[1])) return;
        context.report({ node: node.arguments[1], messageId: "empty" });
      },
    };
  },
};

export default rule;
