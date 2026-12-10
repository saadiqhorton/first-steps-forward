import noSwallowedError from "./no-swallowed-error.mjs";

/** Local ADE ESLint plugin (flat-config compatible). */
const plugin = {
  meta: { name: "eslint-plugin-ade", version: "1.0.0" },
  rules: {
    "no-swallowed-error": noSwallowedError,
  },
};

export default plugin;
