# shared.effect-edges

- **Authority:** the `punks-effect/run-only-at-edges` rule and its `allowedModules` in `oxlint.local.ts`; code evidence in the four edges it lists.
- **Requirement:** an Effect is run only in the modules listed in `allowedModules`: `src/server/platform/effect/runtime.ts` (`serve` for route handlers, server components, `after()` work on one `ManagedRuntime` built from `src/server/platform/effect/app.ts`), `convex/lib/effect/run.ts` (`runQuery` / `runMutation` / `runAction`, on the synchronous scheduler), `src/integrations/effect/runtime.ts` (the phone's I/O, answering an `Outcome`) and `scripts/lib/main.mjs` (`runMain` for each CLI). Every other module returns an Effect and lets its edge run it; a new kind of entry point adds its edge to `allowedModules`.
- **Activation:** adding a route, Convex function, CLI command or browser call, or any code that would call `Effect.run*` or `ManagedRuntime.run*`.
- **Verification:** `npm run lint` reports no `punks-effect/run-only-at-edges` findings.
- **Exceptions:** tests and `main.*` entry files, which the lint rule allows by default.
