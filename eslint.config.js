import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import ade from "./eslint/ade-plugin.mjs";

/** Product source where swallowed errors are gated (not tests or generated bundles). */
const PRODUCT_TEST_IGNORES = [
  "**/*.{test,spec,integration.test}.{mjs,js,cjs,ts,tsx}",
  "**/browser-react-grab.bundle.js",
];

export default tseslint.config(
  {
    ignores: [
      "dist",
      ".pack",
      ".output",
      ".vinxi",
      ".claude/**",
      ".agents/**",
      ".untangle/**",
      "tmp/**",
      "test-tmp/**",
      ".worktrees/**",
      "cook/**",
      "cook-archive/**",
      "artifacts/**",
      "unslop/**",
      "src/components/arc",
      // ADE Desktop is its own npm project with its own lint (npm run desktop:check).
      "desktop/**",
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      ade,
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
          ],
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
      "no-empty": ["error", { allowEmptyCatch: false }],
      "ade/no-swallowed-error": "error",
    },
  },
  // Local service / scripts are mostly .mjs; only gate swallowed errors here so we do not
  // suddenly enforce the whole recommended set on files that were never under ESLint before.
  {
    files: ["src/**/*.{mjs,js,cjs}", "scripts/**/*.{mjs,js,cjs}"],
    ignores: PRODUCT_TEST_IGNORES,
    languageOptions: {
      // 2025+: import attributes (`with { type: "json" }`) in local .mjs modules.
      ecmaVersion: 2025,
      sourceType: "module",
      globals: globals.node,
    },
    plugins: { ade },
    rules: {
      "no-empty": ["error", { allowEmptyCatch: false }],
      "ade/no-swallowed-error": "error",
    },
  },
  {
    files: PRODUCT_TEST_IGNORES.filter((p) => p.includes("test") || p.includes("spec")),
    rules: {
      "no-empty": "off",
      "ade/no-swallowed-error": "off",
    },
  },
  eslintPluginPrettier,
);
