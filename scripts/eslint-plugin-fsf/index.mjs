import noEmptyErrorListener from "./no-empty-error-listener.mjs";
import noSyntheticStdioError from "./no-synthetic-stdio-error.mjs";

/** FSF local ESLint plugin: agent-mistake guards. */
const plugin = {
  meta: { name: "eslint-plugin-fsf", version: "1.0.0" },
  rules: {
    "no-empty-error-listener": noEmptyErrorListener,
    "no-synthetic-stdio-error": noSyntheticStdioError,
  },
};

export default plugin;
