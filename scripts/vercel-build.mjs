#!/usr/bin/env node
// Vercel build (vercel.json buildCommand). With CONVEX_DEPLOY_KEY set, push the Convex schema and functions and
// build against that deployment (`convex deploy` sets NEXT_PUBLIC_CONVEX_URL for the build). Without it, a plain
// `next build`: the app builds with no Convex, webhook or session env at all and reports what is missing at runtime.
import { spawnSync } from "node:child_process";

const run = (command, args) => {
  const result = spawnSync(command, args, { env: process.env, stdio: "inherit" });
  if (result.error) {
    console.error(`vercel-build: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
};

if ((process.env.CONVEX_DEPLOY_KEY ?? "").trim()) {
  console.log("vercel-build: CONVEX_DEPLOY_KEY is set, deploying Convex then building");
  run("npx", ["convex", "deploy", "--cmd", "npm run build"]);
} else {
  console.log("vercel-build: CONVEX_DEPLOY_KEY is not set, building without a Convex deploy");
  run("npm", ["run", "build"]);
}
