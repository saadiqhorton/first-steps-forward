/**
 * Fail when product code attaches an empty error listener, uses an empty
 * `catch`, or no-ops a promise with `.catch(() => {})` / `.catch(() => undefined)`.
 *
 * Prefer rejecting or forwarding the error, logging it with context, or an
 * inline `eslint-disable-next-line ade/no-swallowed-error -- <reason>`.
 */

export const MESSAGE =
  "Do not swallow errors. Reject or forward the error to its owner, log it with context, or mark a justified exception with `eslint-disable-next-line ade/no-swallowed-error -- <reason>`.";

const ERROR_LISTENER_METHODS = new Set(["on", "once", "addListener"]);

/**
 * True for expressions that evaluate to undefined without doing work.
 * `void console.error(error)` is not a no-op — the call handles the error.
 * @param {import('estree').Node | null | undefined} node
 */
function isSideEffectFreeUndefined(node) {
  if (!node) return false;
  if (node.type === "Identifier" && node.name === "undefined") return true;
  if (node.type !== "UnaryExpression" || node.operator !== "void") return false;
  const arg = node.argument;
  return (
    arg != null &&
    (arg.type === "Literal" ||
      (arg.type === "Identifier" && (arg.name === "undefined" || arg.name === "null")))
  );
}

/**
 * True when the function body does nothing (empty block, or returns/evaluates undefined).
 * @param {import('estree').Node | null | undefined} node
 */
export function isNoOpFunction(node) {
  if (!node) return false;
  if (node.type === "ArrowFunctionExpression") {
    if (node.body.type === "BlockStatement") return node.body.body.length === 0;
    return isSideEffectFreeUndefined(node.body);
  }
  if (node.type === "FunctionExpression" || node.type === "FunctionDeclaration") {
    return node.body?.type === "BlockStatement" && node.body.body.length === 0;
  }
  return false;
}

/**
 * Resolve Identifier / similar to a function node when the binding is a no-op.
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').Node | null | undefined} node
 */
function resolveNoOpFunction(context, node) {
  if (!node) return null;
  if (isNoOpFunction(node)) return node;
  if (node.type !== "Identifier") return null;
  // Walk enclosing scopes so module-level helpers used inside functions are still caught.
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const variable = scope.variables.find((v) => v.name === node.name);
    if (!variable) continue;
    for (const def of variable.defs) {
      if (def.type === "Variable" && def.node?.init && isNoOpFunction(def.node.init)) {
        return def.node.init;
      }
      if (def.type === "FunctionName" && def.node && isNoOpFunction(def.node)) return def.node;
    }
    // Shadowing: a binding in this scope wins even when it is not a no-op.
    return null;
  }
  return null;
}

/** @param {import('estree').Node | null | undefined} callee */
function memberPropertyName(callee) {
  if (!callee) return null;
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier"
  ) {
    return callee.property.name;
  }
  if (callee.type === "ChainExpression") return memberPropertyName(callee.expression);
  return null;
}

/** @param {import('estree').Node | null | undefined} node */
function staticStringValue(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (
    node.type === "TemplateLiteral" &&
    node.expressions.length === 0 &&
    node.quasis.length === 1
  ) {
    return node.quasis[0]?.value?.cooked ?? null;
  }
  return null;
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow empty error listeners, empty catch blocks, and no-op promise catches",
    },
    schema: [],
    messages: {
      swallowed: MESSAGE,
    },
  },
  create(context) {
    return {
      CatchClause(node) {
        if (node.body?.type === "BlockStatement" && node.body.body.length === 0) {
          context.report({ node, messageId: "swallowed" });
        }
      },
      CallExpression(node) {
        const method = memberPropertyName(node.callee);
        if (!method) return;

        if (ERROR_LISTENER_METHODS.has(method)) {
          const eventName = staticStringValue(node.arguments[0]);
          if (eventName !== "error") return;
          const listener = resolveNoOpFunction(context, node.arguments[1]);
          if (listener) context.report({ node: node.arguments[1] ?? node, messageId: "swallowed" });
          return;
        }

        if (method === "catch") {
          const handler = node.arguments[0];
          if (!handler) return;
          // Named no-ops are only required for error listeners; promise catches
          // match the empty / undefined arrow (and empty function expression) forms.
          if (isNoOpFunction(handler)) context.report({ node: handler, messageId: "swallowed" });
        }
      },
    };
  },
};

export default rule;
