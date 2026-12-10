import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import ade from "./scripts/eslint-plugin-ade/index.mjs";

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
      // Vendored bundle; not product source.
      "src/local/browser-react-grab.bundle.js",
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
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      ade,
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
      "ade/no-empty-error-listener": "error",
      "ade/no-synthetic-stdio-error": "error",
    },
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node },
    },
    plugins: { ade },
    rules: {
      "ade/no-empty-error-listener": "error",
      "ade/no-synthetic-stdio-error": "error",
    },
  },
  eslintPluginPrettier,
);
