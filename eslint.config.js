import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

// Rust is reached only through src/lib/ipc/ (.principles/frontend.md).
const invokeOnlyInIpc = {
  name: "@tauri-apps/api/core",
  importNames: ["invoke"],
  message: "Call Rust through the wrappers in src/lib/ipc/ instead of invoke().",
};

// The shell knows tools only through the registry (.principles/architecture.md).
const toolsOnlyThroughRegistry = {
  group: ["@/tools/*", "!@/tools/registry", "../tools/*", "!../tools/registry"],
  message: "The app shell may import only src/tools/registry, never a tool directly.",
};

export default tseslint.config(
  { ignores: ["dist", "coverage", "target", "src-tauri", "crates", "plans"] },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/ipc/**", "src/app/**"],
    rules: {
      "no-restricted-imports": ["error", { paths: [invokeOnlyInIpc] }],
    },
  },
  {
    files: ["src/app/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [invokeOnlyInIpc], patterns: [toolsOnlyThroughRegistry] },
      ],
    },
  },
  {
    files: ["*.config.{js,ts}"],
    languageOptions: { globals: globals.node },
  },
  prettier,
);
