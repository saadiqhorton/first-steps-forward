import noEmptyErrorListener from "./no-empty-error-listener.mjs";

/** ADE local ESLint plugin: agent-mistake guards. */
const plugin = {
  meta: { name: "eslint-plugin-ade", version: "1.0.0" },
  rules: {
    "no-empty-error-listener": noEmptyErrorListener,
  },
};

export default plugin;
