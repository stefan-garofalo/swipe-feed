#!/usr/bin/env node
// @ts-check
// Vercel build (vercel.json buildCommand): a Convex deploy wrapping `npm run build` when CONVEX_DEPLOY_KEY is set,
// else `npm run build`. Exits with the build's exit code. See lib/build.mjs.
import { vercelBuild } from "./lib/build.mjs";
import { runMain } from "./lib/main.mjs";

await runMain(vercelBuild, { dotEnv: false, name: "vercel-build" });
