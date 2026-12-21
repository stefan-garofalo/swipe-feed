#!/usr/bin/env node
// @ts-check
// One-off: copy the old Neon/Postgres data into Convex. Safe to re-run (rows are upserted by their own ids).
//   DATABASE_URL=postgres://... CONVEX_URL=https://<deployment>.convex.cloud CONVEX_SERVER_SECRET=... \
//     node scripts/migrate-neon-to-convex.mjs [--dry-run]
// The sealed X tokens move as they are, so keep the same SESSION_SECRET in Vercel and you stay connected to X.
import * as Effect from "effect/Effect";
import { runMain } from "./lib/main.mjs";
import { migrate } from "./lib/migrate.mjs";

const program = Effect.as(migrate(process.argv.includes("--dry-run")), 0);

await runMain(program, { dotEnv: false, name: "migrate" });
