import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";
import ade from "../scripts/eslint-plugin-ade/index.mjs";

export default tseslint.config(
  { ignores: ["node_modules/**", "out/**", "dist/**", "release/**", ".cache/**", "test-results/**", "playwright-report/**", "renderer/generated/**"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx,js,mjs}"],
    languageOptions: { ecmaVersion: 2023, globals: { ...globals.node } },
    plugins: { ade },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      // Spawning must go through argv arrays; never a shell.
      "no-restricted-imports": [
        "error",
        { paths: [{ name: "node:child_process", importNames: ["exec", "execSync"], message: "Spawn with an argv array (cross-spawn), never a shell." }] },
      ],
      "ade/no-empty-error-listener": "error",
      "ade/no-synthetic-stdio-error": "error",
    },
  },
  {
    files: ["renderer/**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { "react-hooks": reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
);
