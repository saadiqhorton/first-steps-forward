// Ban synthetic `child.stdin.emit("error", ...)` (and stdout/stderr) in tests.
// Reproduce pipe races with a real child (piped-child.test-helper.mjs).

const STDIO = new Set(["stdin", "stdout", "stderr"]);

function lit(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0 && node.quasis.length === 1)
    return node.quasis[0].value.cooked;
  return null;
}

function propName(node) {
  if (!node || (node.type !== "MemberExpression" && node.type !== "OptionalMemberExpression"))
    return null;
  if (node.computed) return lit(node.property);
  return node.property.type === "Identifier" ? node.property.name : null;
}

function isTestFile(filename) {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(filename) || /[/\\]test[/\\]/.test(filename);
}

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow synthetic stdio emit('error') in tests; use piped-child.test-helper.mjs",
    },
    schema: [],
    messages: {
      synthetic:
        "Do not synthesize child stdio errors with .emit('error'). Spawn a real piped child via src/local/piped-child.test-helper.mjs (killForStdinEpipe) so the race is real.",
    },
  },
  create(context) {
    const filename = context.filename || context.getFilename?.() || "";
    if (!isTestFile(filename)) return {};
    return {
      CallExpression(node) {
        if (propName(node.callee) !== "emit") return;
        if (lit(node.arguments[0]) !== "error") return;
        const target = node.callee.object;
        if (!STDIO.has(propName(target))) return;
        context.report({ node, messageId: "synthetic" });
      },
    };
  },
};

export default rule;
