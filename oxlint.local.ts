import { defineConfig } from "oxlint";

// Project-owned lint rules for this Software Scope. hi writes this file once and never changes it.
export default defineConfig({
  overrides: [
    {
      // Typed errors live together in each domain's `errors.ts` (one `Schema.TaggedError` class per failure), and a
      // family of related service tags in its `services.ts`.
      files: ["**/errors.ts", "**/services.ts"],
      rules: { "max-classes-per-file": "off" },
    },
    {
      // shadcn/ui components keep the upstream source shape (function declarations, upstream prop order), so
      // `npx shadcn@latest add --diff` stays readable when a component is updated. Type-safety rules still apply.
      files: ["src/ui/**"],
      rules: {
        "func-style": "off",
        "import/consistent-type-specifier-style": "off",
        "jsx-a11y/prefer-tag-over-role": "off",
        "no-use-before-define": "off",
        "react/function-component-definition": "off",
        "sort-keys": "off",
        "typescript/array-type": "off",
      },
    },
  ],
  rules: {
    // Effect programs are anonymous generators (`Effect.gen(function* () {...})`); their span name comes from
    // `Effect.fn("Name")`, so a generator name would only repeat (and shadow) the binding it is assigned to.
    "func-names": ["error", "as-needed", { generators: "never" }],
    // The Effect edges: the only modules that run an Effect. Next.js route handlers and `after()` work run through the
    // server runtime, Convex handlers through the Convex adapter, the phone's I/O through the browser runtime, and
    // each CLI entry through its own main.
    "punks-effect/run-only-at-edges": [
      "error",
      {
        allowedModules: [
          "convex/lib/effect/run.ts",
          "scripts/lib/main.mjs",
          "src/integrations/effect/runtime.ts",
          "src/server/platform/effect/runtime.ts",
        ],
      },
    ],
    // `Effect.forEach`, `Stream.runForEach` and `Option.forEach` are not `Array#forEach`; plain arrays use for...of.
    "unicorn/no-array-for-each": "off",
    // Effect's data-first calls (`Effect.map(self, f)`, `Option.filter(self, f)`) are not an array method's thisArg.
    "unicorn/no-array-method-this-argument": "off",
    // `Schema.TaggedError<Self, Brand>()(tag, fields)` is a class factory, not an error thrown without `new`.
    "unicorn/throw-new-error": "off",
  },
});
