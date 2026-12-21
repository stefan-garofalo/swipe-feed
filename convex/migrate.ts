// One-off import of the old Neon/Postgres data (scripts/migrate-neon-to-convex.mjs). Idempotent: each row is upserted
// by its natural key, so the script can be re-run. Rows are validated against the schema on write.
import { v } from "convex/values";
import type { JsonRecord } from "../src/lib/json";
import type { MutationCtx } from "./_generated/server";
import { serverMutation } from "./lib/server";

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

type Row = JsonRecord;
type Table = typeof tables.type;

const findExisting = (ctx: MutationCtx, table: Table, row: Row) => {
  const text = (key: string) => String(row[key] ?? "");
  switch (table) {
    case "items":
    case "requests":
    case "threads":
    case "rejectionReasons": {
      return ctx.db
        .query(table)
        .withIndex("byId", (q) => q.eq("id", text("id")))
        .unique();
    }
    case "decisions": {
      return ctx.db
        .query("decisions")
        .withIndex("byItem", (q) => q.eq("itemId", text("itemId")))
        .unique();
    }
    case "kv": {
      return ctx.db
        .query("kv")
        .withIndex("byK", (q) => q.eq("k", text("k")))
        .unique();
    }
    case "media": {
      return ctx.db
        .query("media")
        .withIndex("byKey", (q) => q.eq("key", text("key")))
        .unique();
    }
    case "xPosts": {
      return ctx.db
        .query("xPosts")
        .withIndex("byRequestPart", (q) =>
          q.eq("requestId", text("requestId")).eq("partIndex", Number(row.partIndex)),
        )
        .unique();
    }
    case "pushSubscriptions": {
      return ctx.db
        .query("pushSubscriptions")
        .withIndex("byEndpoint", (q) => q.eq("endpoint", text("endpoint")))
        .unique();
    }
    default: {
      return null;
    }
  }
};

const importRow = async (ctx: MutationCtx, table: Table, row: Row) => {
  const existing = await findExisting(ctx, table, row);
  // SAFETY: the row was mapped by the migration script to this table's shape; Convex validates it on write.
  const doc = (table === "items" ? { decided: false, ...row } : row) as never;
  await (existing ? ctx.db.replace(existing._id, doc) : ctx.db.insert(table, doc));
};

/** Upsert the rows one after another, so a later row with the same natural key replaces the earlier one. */
const importInOrder = async (ctx: MutationCtx, table: Table, rows: Row[]): Promise<number> => {
  const [row, ...rest] = rows;
  if (!row) {
    return 0;
  }
  await importRow(ctx, table, row);
  const later = await importInOrder(ctx, table, rest);
  return 1 + later;
};

export const importRows = serverMutation({
  args: { rows: v.array(v.any()), table: tables },
  handler: (ctx, { rows, table }) => importInOrder(ctx, table, rows),
});

/** After importing decisions: set items.decided from the decisions table. */
export const recountDecided = serverMutation({
  args: {},
  handler: async (ctx) => {
    const items = await ctx.db.query("items").collect();
    const flips = await Promise.all(
      items.map(async (item) => {
        const decision = await ctx.db
          .query("decisions")
          .withIndex("byItem", (q) => q.eq("itemId", item.id))
          .first();
        const decided = Boolean(decision);
        if (decided === item.decided) {
          return 0;
        }
        await ctx.db.patch(item._id, { decided });
        return 1;
      }),
    );
    return flips.reduce<number>((sum, flip) => sum + flip, 0);
  },
});
