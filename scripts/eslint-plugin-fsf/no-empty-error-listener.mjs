// Ban empty 'error' listeners (`x.on("error", () => {})` and named empty
// functions like onPeerGoneError). Peer-gone write errors belong in
// handleStreamErrors from src/local/peer-gone-errors.mjs (required onError).

const LISTEN = new Set(["on", "once", "addListener"]);

function eventName(node) {
  const arg = node.arguments[0];
  if (!arg) return null;
  if (arg.type === "Literal" && typeof arg.value === "string") return arg.value;
  if (arg.type === "TemplateLiteral" && arg.expressions.length === 0 && arg.quasis.length === 1)
    return arg.quasis[0].value.cooked;
  return null;
}

/** Empty body (comments don't count) or `() => undefined` / `() => null`. */
function isEmptyFunctionLike(node) {
  if (!node) return false;
  if (
    node.type !== "ArrowFunctionExpression" &&
    node.type !== "FunctionExpression" &&
    node.type !== "FunctionDeclaration"
  ) {
    return false;
  }
  if (node.body?.type === "BlockStatement") return node.body.body.length === 0;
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

function findVariable(scope, name) {
  for (let current = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (variable) return variable;
  }
  return null;
}

/** Resolve Identifier handlers to their definition; flag empty named functions. */
function isEmptyHandler(context, handler) {
  if (isEmptyFunctionLike(handler)) return true;
  if (!handler || handler.type !== "Identifier") return false;
  const scope = context.sourceCode.getScope(handler);
  const variable = findVariable(scope, handler.name);
  if (!variable) return false;
  for (const def of variable.defs) {
    if (def.type === "FunctionName" && isEmptyFunctionLike(def.node)) return true;
    if (def.type === "Variable" && isEmptyFunctionLike(def.node.init)) return true;
  }
  return false;
}

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow empty error listeners; use handleStreamErrors from src/local/peer-gone-errors.mjs",
    },
    schema: [],
    messages: {
      empty:
        "Empty error listener swallows every failure. Use handleStreamErrors(emitter, { onError }) from src/local/peer-gone-errors.mjs (peer-gone codes only; onError is required).",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        // Optional forms (`a?.on(...)`, `a.on?.(...)`) are still CallExpression;
        // do not also visit ChainExpression or the same call is reported twice.
        if (!LISTEN.has(propertyName(node.callee))) return;
        if (eventName(node) !== "error") return;
        if (!isEmptyHandler(context, node.arguments[1])) return;
        context.report({ node: node.arguments[1], messageId: "empty" });
      },
    };
  },
};

export default rule;
