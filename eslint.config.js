/**
 * Lint policy. Application code (src/, public/, scripts/) runs typescript-eslint's strict
 * type-checked rules plus hard size and complexity limits; tests run the strict rule set.
 * Inline `eslint-disable` comments are not allowed anywhere.
 */
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

const LIMITS = {
  "max-lines": ["error", { max: 150, skipBlankLines: true, skipComments: true }],
  "max-lines-per-function": ["error", { max: 40, skipBlankLines: true, skipComments: true }],
  complexity: ["error", 10],
  "max-depth": ["error", 3],
  "max-params": ["error", 4],
  "no-warning-comments": "error",
  "no-console": "error",
  "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
};

export default tseslint.config(
  { ignores: ["node_modules", "coverage", ".vercel"] },
  { linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "error" } },
  js.configs.recommended,
  {
    files: ["src/**/*.ts", "public/**/*.js", "scripts/**/*.ts"],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: LIMITS,
  },
  { files: ["test/**/*.ts", "*.js"], extends: [tseslint.configs.strict] },
  { files: ["src/**", "test/**", "scripts/**", "*.js"], languageOptions: { globals: globals.node } },
  { files: ["public/**"], languageOptions: { globals: globals.browser } },
  { files: ["scripts/**"], rules: { "no-console": "off" } }, // deploy scripts report progress on the terminal
  {
    rules: {
      eqeqeq: ["error", "always", { null: "ignore" }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
    },
  },
);
