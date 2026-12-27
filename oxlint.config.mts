import { defineConfig } from "oxlint";

export default defineConfig({
    plugins: ["eslint", "unicorn", "oxc", "node"],
    // An untyped CommonJS module: no type-aware rules, no restriction or pedantic categories.
    categories: {
        correctness: "error",
        suspicious: "error",
        style: "error",
    },
    env: { node: true, commonjs: true },
    options: { reportUnusedDisableDirectives: "error" },
    rules: {
        eqeqeq: ["error", "smart"],
        curly: ["error", "multi-line"],
        "one-var": ["error", "never"],
        "func-style": ["error", "declaration"],
        "prefer-arrow-callback": ["error", { allowNamedFunctions: true }],
        "prefer-destructuring": ["error", { object: true, array: false }],
        // `_cache` and `_pending` are fields of the exported class.
        "no-underscore-dangle": ["error", { allow: ["_cache", "_pending"] }],

        // Rules of ESLint's configuration outside these categories.
        "no-case-declarations": "error",
        "no-else-return": "error",
        "no-empty": "error",
        "no-fallthrough": "error",
        "no-prototype-builtins": "error",
        "no-redeclare": "error",
        "no-regex-spaces": "error",
        "no-undef": "error",
        "no-useless-assignment": "error",
        "no-var": "error",

        // The API takes Node.js-style callbacks, which get `null` for no error.
        "unicorn/no-null": "off",
        // Splice and pending counts are intentional literals, and `c` names a chunk.
        "no-magic-numbers": "off",
        "id-length": "off",
        // Sizes, and orders that do not follow the code's structure.
        "max-statements": "off",
        "sort-keys": "off",
        // Not yet applied to this code: each needs its own change to it.
        "no-shadow": "off",
        "prefer-spread": "off",
        "node/callback-return": "off",
        "unicorn/prefer-string-raw": "off",
        "unicorn/text-encoding-identifier-case": "off",
        "unicorn/throw-new-error": "off",
    },
    overrides: [
        {
            // The tests are an ES module that sets up a server and files once.
            files: ["*.spec.mjs"],
            rules: {
                // Oxfmt orders imports.
                "sort-imports": "off",
                "init-declarations": "off",
                "node/no-sync": "off",
                "no-ternary": "off",
            },
        },
    ],
});
