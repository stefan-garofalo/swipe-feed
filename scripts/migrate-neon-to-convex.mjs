#!/usr/bin/env node
// One-off: copy the old Neon/Postgres data into Convex. Safe to re-run (rows are upserted by their own ids).
//   DATABASE_URL=postgres://... CONVEX_URL=https://<deployment>.convex.cloud CONVEX_SERVER_SECRET=... \
//     node scripts/migrate-neon-to-convex.mjs [--dry-run]
// The sealed X tokens move as they are, so keep the same SESSION_SECRET in Vercel and you stay connected to X.
import { ConvexHttpClient } from "convex/browser";
import postgres from "postgres";
import { api } from "../convex/_generated/api.js";

const TABLES = [
  ["media", "media"],
  ["items", "items"],
  ["threads", "threads"],
  ["requests", "requests"],
  ["decisions", "decisions"],
  ["x_posts", "xPosts"],
  ["kv", "kv"],
  ["push_subscriptions", "pushSubscriptions"],
  ["rejection_reasons", "rejectionReasons"],
];
const BATCH = 100;
const dryRun = process.argv.includes("--dry-run");

const camel = (name) =>
  name.replaceAll(/_(?<letter>[a-z])/gu, (_match, letter) => letter.toUpperCase());

/** snake_case columns to camelCase fields, timestamps to epoch ms, SQL nulls kept (every nullable field allows null). */
const mapRow = (table, row) => {
  const out = {};
  for (const [column, value] of Object.entries(row)) {
    out[camel(column)] = value instanceof Date ? value.getTime() : value;
  }
  if (table === "items") {
    out.created ??= Date.now();
    out.alts ??= [];
    delete out.decided;
  }
  if (table === "kv" && out.v === null) {
    out.v = {};
  }
  return out;
};

const required = (name) => {
  const value = process.env[name];
  if (!value) {
    console.error(`migrate: set ${name}`);
    process.exit(1);
  }
  return value;
};

const sql = postgres(required("DATABASE_URL"), { max: 1, prepare: false });
const convexUrl = process.env.CONVEX_URL || required("NEXT_PUBLIC_CONVEX_URL");
const secret = required("CONVEX_SERVER_SECRET");
const client = new ConvexHttpClient(convexUrl);

/** Import the rows in batches of BATCH, one batch at a time. */
const importRows = async (table, rows, start = 0) => {
  if (start >= rows.length) {
    return;
  }
  await client.mutation(api.migrate.importRows, {
    rows: rows.slice(start, start + BATCH),
    secret,
    table,
  });
  await importRows(table, rows, start + BATCH);
};

/** Copy the tables in order, one after another (the log lines follow TABLES). */
const migrateTables = async (index = 0) => {
  if (index >= TABLES.length) {
    return;
  }
  const [source, table] = TABLES[index];
  const exists = await sql`select to_regclass(${`public.${source}`}) as t`;
  if (exists[0]?.t) {
    const found = await sql.unsafe(`select * from "${source}"`);
    const rows = found.map((row) => mapRow(table, row));
    if (!dryRun) {
      await importRows(table, rows);
    }
    console.log(
      `${source} -> ${table}: ${rows.length} row${rows.length === 1 ? "" : "s"}${dryRun ? " (dry run)" : ""}`,
    );
  } else {
    console.log(`${source}: not in this database, skipped`);
  }
  await migrateTables(index + 1);
};

try {
  await migrateTables();
  if (!dryRun) {
    const recounted = await client.mutation(api.migrate.recountDecided, { secret });
    console.log(`items.decided recomputed for ${recounted} items`);
  }
} finally {
  await sql.end();
}
