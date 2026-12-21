# Managed lint

Built by `hi update` from the Harness Intelligence Registry; local edits are overwritten. Change
`.devpunks/settings.json` (`packs`, `lint.scopes`, `lint.exclude`, `lint.disabledAssets`) and run
`hi update` instead. `lint.disabledAssets` lists asset ids that are never installed.

Each Software Scope gets a Built `oxlint.config.ts`: the Ultracite `core` preset first, then framework
presets and config extensions, then each selected asset's plugins and rules, then the scope's
`oxlint.local.ts` last, so project rules win. Asset specs live in `.devpunks/specs/lint/assets/`. The
first install adds the toolchain `oxfmt@0.72.0`, `oxlint@1.94.0`, `ultracite@7.12.4` only where a package is missing. After that, the
project owns these versions; `hi update` does not change them.

## Project lint rules

Put project-specific rules, categories, `env`, `overrides`, and `ignorePatterns` in the scope's
`oxlint.local.ts`. `hi` writes it once (seeded from an existing `oxlint.config.ts` on adoption) and never
changes it. A rule for a JS plugin must name a built-in Oxlint plugin or a `jsPlugins` alias that
`oxlint.local.ts` declares itself. The root scope never lints the Managed Artifact homes `.agents`,
`.claude`, `.codex`, `.cursor`, `.devpunks`, `.devpunks-cache`, `.opencode`, and `opensrc`.

Run `node .agents/scripts/managed-lint-runner.mjs` from the repository root for every scope, or the
`lint` script inside one scope. Pass explicit files after `--`, or as a list with `--files-from <file>`
or `--files-from -` (standard input; NUL- or newline-separated). Exit codes: `0` clean, `1` findings,
`2` operational failure.

To run a step before Oxlint, such as `next typegen` or `turbo run typegen` for type-aware rules, set
`lint.prepare` in `.devpunks/settings.json` to an array of shell commands. The `lint` scripts,
the Commit Gate, and `hi update` run each command once, in order, from the repository root, before the
first Oxlint process. The edit-time lint hook skips them: it runs on every edit within a short timeout. A run with
no files to lint runs no command. A command that fails stops the run with exit code `2` and shows the
end of its output. `hi update` keeps `lint.prepare`.

When `@effect/tsgo` 0.59.0 or later is installed, managed lint runs Oxlint through `effect-tsgo oxlint`,
so Effect rules need no patched `node_modules`. An editor that starts stock `oxlint` needs the
project's own `effect-tsgo patch --no-typescript --oxlint`.

The type-aware rules of `effect-tsgo-recommended` scopes run on tsrs: `effect-tsgo --tsrs-lint oxlint`.
It needs `@effect/tsgo` 0.67.0 or later and the `tsrs` devDependency, not `oxlint-tsgolint`. To run
them on tsgolint instead, set `lint.typeAwareBackend` to `"tsgolint"`, install `oxlint-tsgolint` in
each such scope, and run `hi update`.

## Effect Language Service plugin

`hi update` adds `{ "name": "@effect/language-service", "ignoreEffectWarningsInTscExitCode": true }`
to `compilerOptions.plugins` in the `tsconfig.json` of each scope that gets the
`effect-tsgo-recommended` devDependencies, unless an entry with that name is already in effect (its
own or an `extends` base's). It keeps the other entries, comments and options, and never creates a
tsconfig; one it cannot edit is a `merge-reported` row. `hi diff` reports a missing entry.

Type-check an Effect scope with `effect-tsgo tsrs --noEmit -p tsconfig.json`: `bun check` ignores
tsconfig `plugins`, so it reports no Effect diagnostic. Type-check other scopes with
`bun check --no-script -p tsconfig.json` (Bun 1.4.4 or later); never `tsc` or tsgo. The type check
prints every Effect diagnostic and fails on type errors and Effect errors; managed lint also fails
on Effect warnings. Suppress an Effect rule in both with
`// @effect-diagnostics-next-line <rule>:off -- Effect edge: <reason>`; an `oxlint-disable` comment
silences managed lint only. The editor needs the same entry: run `effect-tsgo tsc --lsp --stdio`
as its TypeScript server, or `effect-tsgo patch` with `typescript` 7 installed.

## Type-checking the lint config

The Built `oxlint.config.ts` imports `./oxlint.local.ts` with its `.ts` extension, because Oxlint loads
the config with Node's native `import()`, which needs it. A tsconfig that includes `**/*.ts`, such as
the Next.js default, then type-checks both files and fails with TS5097 ("An import path can only end
with a '.ts' extension when 'allowImportingTsExtensions' is enabled"). The project owns its tsconfig;
`hi update` adds only the plugin entry above. Use one of these fixes in that tsconfig:

- Add `"allowImportingTsExtensions": true` to `compilerOptions`. TypeScript accepts it only with
  `noEmit` or `emitDeclarationOnly`; the Next.js tsconfig already sets `noEmit: true`.
- Add `oxlint.config.ts` and `oxlint.local.ts` to `exclude`. This is simpler, but then nothing
  type-checks the lint config.

## Software Scopes

- `.`: `bun-test-core`, `effect-edge`, `effect-no-barrel-imports`, `effect-tsgo-recommended`, `next-core`, `next-leafmost-suspense`, `react-core`, `react-frontend-layers`, `react-you-might-not-need-an-effect`, `typescript-anti-slop`, `vitest-core`

## Selected assets

### bun-test-core

- Description: eslint-plugin-jest test rules for tests that import from `bun:test`, which the native Vitest and Jest plugins skip.
- Packs: `quality`
- Oxlint presets: `ultracite/oxlint/vitest`
- Required dev dependencies: `eslint`, `eslint-plugin-jest`

### effect-edge

- Description: Effect-edge rules from @punks/lints/effect: run an Effect only at an Effect edge, no Promise round trip, no empty-context run, no unowned fork, and an `Effect edge:` reason on each Effect suppression.
- Packs: `effect`
- Oxlint presets: (none)
- Required dev dependencies: `@punks/lints`

### effect-no-barrel-imports

- Description: Effect architectural rule that blocks barrel-package imports.
- Packs: `effect`
- Oxlint presets: (none)
- Required dev dependencies: `@effect/eslint-plugin`, `@typescript-eslint/utils`, `eslint`

### effect-tsgo-recommended

- Description: Effect tsgo recommended type-aware Oxlint rules.
- Packs: `effect`
- Oxlint presets: (none)
- Required dev dependencies: `@effect/tsgo`, `tsrs`

### next-core

- Description: Ultracite Next.js preset for the main web application.
- Packs: `nextjs`
- Oxlint presets: `ultracite/oxlint/next`
- Required dev dependencies: (none)

### next-leafmost-suspense

- Description: Leafmost-Suspense rule from @punks/lints/next: with cacheComponents on, each data read gets its own <Suspense> at the leaf.
- Packs: `nextjs`
- Oxlint presets: (none)
- Required dev dependencies: `@punks/lints`

### punks-anti-slop-transition

- Description: Explicit Anti-Slop adoption policy for existing Harness workspaces.
- Packs: (none)
- Package names: `@punks/api`, `@punks/backoffice`, `@punks/cli`, `@punks/features-auth-server`, `@punks/features-backoffice-access-model`, `@punks/features-reports-model`, `@punks/features-scaffold-model`, `@punks/features-telemetry-model`, `@punks/features-telemetry-server`, `@punks/modules-auth-server`, `@punks/modules-db-server`, `@punks/modules-env`, `@punks/modules-env-client`, `@punks/modules-env-server`, `@punks/modules-http-contract`, `@punks/tooling-config`, `@punks/ui-design-system`, `@punks/web`, `@punks/wiki`
- Oxlint presets: (none)
- Required dev dependencies: (none)

### punks-backoffice-canonical

- Description: Canonical lint exceptions for the Harness backoffice package.
- Packs: (none)
- Package names: `@punks/backoffice`
- Oxlint presets: (none)
- Required dev dependencies: (none)

### punks-cli-canonical

- Description: Canonical lint policy for the shipped Harness CLI package.
- Packs: (none)
- Package names: `@punks/cli`
- Oxlint presets: (none)
- Required dev dependencies: (none)

### react-core

- Description: Ultracite React preset for rendered app and shared UI code.
- Packs: `react`
- Oxlint presets: `ultracite/oxlint/react`
- Required dev dependencies: (none)

### react-frontend-layers

- Description: First-party frontend-domain-structure rules enforcing the layer model: routes, composition, features, entities, modules, integrations, ui.
- Packs: `react`
- Oxlint presets: (none)
- Required dev dependencies: `@oxlint/plugins`

### react-you-might-not-need-an-effect

- Description: Guidance rules that push React code away from unnecessary effects.
- Packs: `react`
- Oxlint presets: (none)
- Required dev dependencies: `eslint-plugin-react-you-might-not-need-an-effect`

### typescript-anti-slop

- Description: Vendored Anti-Slop rules for rejecting low-evidence TypeScript and JavaScript patterns.
- Packs: `typescript`
- Oxlint presets: (none)
- Required dev dependencies: `@oxlint/plugins`

### vitest-core

- Description: Ultracite Vitest preset for repo-owned test globs.
- Packs: `quality`
- Oxlint presets: `ultracite/oxlint/vitest`
- Required dev dependencies: (none)
