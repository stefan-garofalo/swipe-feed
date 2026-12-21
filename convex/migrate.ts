// One-off import of the old Neon/Postgres data (scripts/migrate-neon-to-convex.mjs). Idempotent: each row is upserted
// by its natural key, so the script can be re-run. Rows are validated against the schema on write.
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import { mutation } from "./_generated/server";
import { asServer, runMutation } from "./lib/effect/run";
import { read, write } from "./lib/effect/services";
import { jsonOf, numberOf, recordOf, textOf } from "./lib/json";
import type { JsonObject } from "./lib/json";

const tables = v.union(
  v.literal("items"),
  v.literal("decisions"),
  v.literal("requests"),
  v.literal("kv"),
  v.literal("threads"),
  v.literal("media"),
  v.literal("xPosts"),
  v.literal("pushSubscriptions"),
  v.literal("rejectionReasons"),
);

type Table = typeof tables.type;

const findExisting = (table: Table, row: JsonObject) => {
  const text = (key: string) => textOf(row[key]);
  if (table === "decisions") {
    return read((ctx) =>
      ctx.db
        .query("decisions")
        .withIndex("byItem", (q) => q.eq("itemId", text("itemId")))
        .unique(),
    );
  }
  if (table === "kv") {
    return read((ctx) =>
      ctx.db
        .query("kv")
        .withIndex("byK", (q) => q.eq("k", text("k")))
        .unique(),
    );
  }
  if (table === "media") {
    return read((ctx) =>
      ctx.db
        .query("media")
        .withIndex("byKey", (q) => q.eq("key", text("key")))
        .unique(),
    );
  }
  if (table === "xPosts") {
    return read((ctx) =>
      ctx.db
        .query("xPosts")
        .withIndex("byRequestPart", (q) =>
          q.eq("requestId", text("requestId")).eq("partIndex", numberOf(row.partIndex)),
        )
        .unique(),
    );
  }
  if (table === "pushSubscriptions") {
    return read((ctx) =>
      ctx.db
        .query("pushSubscriptions")
        .withIndex("byEndpoint", (q) => q.eq("endpoint", text("endpoint")))
        .unique(),
    );
  }
  // items, requests, threads, rejectionReasons: the app's own string id
  return read((ctx) =>
    ctx.db
      .query(table)
      .withIndex("byId", (q) => q.eq("id", text("id")))
      .unique(),
  );
};

/** An imported items row starts undecided unless the script says otherwise. */
const withDefaults = (table: Table, row: JsonObject): JsonObject =>
  table === "items" ? Object.fromEntries([["decided", false], ...Object.entries(row)]) : row;

const importRow = Effect.fn("Migrate.importRow")(function* (table: Table, row: JsonObject) {
  const existing = yield* findExisting(table, row);
  // SAFETY: the row was mapped by the migration script to this table's shape; Convex validates it against the table
  // schema on write and rejects the import otherwise, so this cast only defers the check to that validator.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Convex's write validator is the row decoder here.
  const doc = withDefaults(table, row) as never;
  yield* existing === null
    ? write((ctx) => ctx.db.insert(table, doc))
    : write((ctx) => ctx.db.replace(existing._id, doc));
});

/** Upsert the rows one after another, so a later row with the same natural key replaces the earlier one. */
const importAll = Effect.fn("Migrate.importRows")(function* (
  table: Table,
  rows: readonly JsonObject[],
) {
  yield* Effect.forEach(rows, (row) => importRow(table, row), { discard: true });
  return rows.length;
});

/** After importing decisions: set items.decided from the decisions table. */
const recount = Effect.gen(function* () {
  const items = yield* read((ctx) => ctx.db.query("items").collect());
  const flips = yield* Effect.forEach(
    items,
    (item) =>
      Effect.gen(function* () {
        const decision = yield* read((ctx) =>
          ctx.db
            .query("decisions")
            .withIndex("byItem", (q) => q.eq("itemId", item.id))
            .first(),
        );
        const decided = decision !== null;
        if (decided === item.decided) {
          return 0;
        }
        yield* write((ctx) => ctx.db.patch(item._id, { decided }));
        return 1;
      }),
    { concurrency: "unbounded" },
  );
  return flips.reduce<number>((sum, flip) => sum + flip, 0);
});

export const importRows = mutation({
  args: { rows: v.array(v.any()), secret: v.string(), table: tables },
  handler: (ctx, { rows, secret, table }) =>
    runMutation(
      ctx,
      asServer(
        secret,
        importAll(
          table,
          rows.map((row) => recordOf(jsonOf(row))),
        ),
      ),
    ),
});

export const recountDecided = mutation({
  args: { secret: v.string() },
  handler: (ctx, { secret }) => runMutation(ctx, asServer(secret, recount)),
});
