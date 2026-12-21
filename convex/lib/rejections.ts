// Rejection reasons: optional feedback when the owner skips a draft. The agent reads `open` ones and settles them once
// it has absorbed them. Same contract as PR #5 on Postgres: one row per item, a new reason (or a re-skip) reopens it.
import { finite } from "../../src/lib/json";
import type { Json, JsonRecord } from "../../src/lib/json";
import type { MutationCtx } from "../_generated/server";
import { decisionDoc, fail, itemDoc, itemsById, rejectionForItem, rejectionOut } from "./db";
import type { Ctx } from "./db";

const REASON_MAX = 4000;
const NOTE_MAX = 4000;

export const clearRejection = async (ctx: MutationCtx, itemId: string) => {
  const row = await rejectionForItem(ctx, itemId);
  if (row) {
    await ctx.db.delete(row._id);
  }
};

/** Upsert an open reason; re-skip after undo (or editing later) reopens it and clears any earlier settlement. */
export const upsertReason = async (ctx: MutationCtx, itemId: string, reason: string) => {
  const now = Date.now();
  const existing = await rejectionForItem(ctx, itemId);
  const fields = {
    reason,
    settledAt: null,
    settlementNote: null,
    status: "open" as const,
    updatedAt: now,
  };
  await (existing
    ? ctx.db.patch(existing._id, fields)
    : ctx.db.insert("rejectionReasons", {
        ...fields,
        createdAt: now,
        id: crypto.randomUUID(),
        itemId,
      }));
  const row = await rejectionForItem(ctx, itemId);
  return row ? rejectionOut(row) : null;
};

export const cleanReason = (value: Json | undefined) =>
  String(value ?? "")
    .trim()
    .slice(0, REASON_MAX);

/** Owner: create or update the reason on an item that is skipped (a plain 'pass' with no request). */
export const saveRejection = async (ctx: MutationCtx, body: JsonRecord) => {
  const itemId = String(body.itemId ?? "").trim();
  const reason = cleanReason(body.reason);
  if (!itemId) {
    return fail("itemId required");
  }
  if (!reason) {
    return fail("reason required");
  }
  const item = await itemDoc(ctx, itemId);
  if (!item) {
    return fail("unknown item", 404);
  }
  const decision = await decisionDoc(ctx, itemId);
  if (decision?.status !== "pass" || decision.requestId) {
    return fail("item is not skipped", 409);
  }
  return { item, ok: true as const, rejection: await upsertReason(ctx, itemId, reason) };
};

interface ListArgs {
  limit?: string | null;
  offset?: string | null;
  status?: string | null;
}

const clampInt = (value: string | null | undefined, fallback: number, min: number, max: number) => {
  const parsed = finite(value);
  return Math.min(max, Math.max(min, parsed === null ? fallback : Math.trunc(parsed)));
};

/** GET /api/agent/rejections?status=open|settled|all (default open), newest first, with the item's context. */
export const listRejections = async (ctx: Ctx, args: ListArgs) => {
  const filter = (args.status || "open").toLowerCase();
  if (filter !== "open" && filter !== "settled" && filter !== "all") {
    return fail("status must be 'open', 'settled', or 'all'");
  }
  const limit = clampInt(args.limit, 100, 1, 200);
  const offset = clampInt(args.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const rows =
    filter === "all"
      ? await ctx.db
          .query("rejectionReasons")
          .withIndex("byCreated")
          .order("desc")
          .take(offset + limit)
      : await ctx.db
          .query("rejectionReasons")
          .withIndex("byStatus", (q) => q.eq("status", filter))
          .order("desc")
          .take(offset + limit);
  const page = rows.slice(offset);
  const items = await itemsById(
    ctx,
    page.map((row) => row.itemId),
  );
  const rejections = [];
  for (const row of page) {
    const item = items.get(row.itemId);
    if (item) {
      rejections.push({
        ...rejectionOut(row),
        alts: item.alts,
        batch: item.batch ?? null,
        caption: item.caption,
        kind: item.kind,
        num: item.num ?? null,
        numbers: item.numbers,
        quote: item.quote ?? null,
        source: item.source,
        title: item.title,
      });
    }
  }
  return { filter, limit, offset, rejections };
};

/** POST /api/agent/rejections/settle {ids, note?}: each id may be a rejection id or an item id. */
export const settleRejections = async (ctx: MutationCtx, body: JsonRecord) => {
  if (!Array.isArray(body.ids) || !body.ids.length) {
    return fail("ids must be a non-empty list");
  }
  if (body.ids.length > 200) {
    return fail("200 ids per call at most");
  }
  const ids = [...new Set(body.ids.map((id) => String(id ?? "").trim()).filter(Boolean))];
  if (!ids.length) {
    return fail("ids must be a non-empty list");
  }
  const note =
    body.note === null || body.note === undefined || body.note === ""
      ? null
      : String(body.note).trim().slice(0, NOTE_MAX) || null;
  const targets = new Map<string, NonNullable<Awaited<ReturnType<typeof rejectionForItem>>>>();
  const matches = await Promise.all(
    ids.map((id) =>
      Promise.all([
        ctx.db
          .query("rejectionReasons")
          .withIndex("byId", (q) => q.eq("id", id))
          .unique(),
        rejectionForItem(ctx, id),
      ]),
    ),
  );
  for (const row of matches.flat()) {
    if (row) {
      targets.set(row.id, row);
    }
  }
  if (!targets.size) {
    return fail("no matching rejection reasons", 404);
  }
  const now = Date.now();
  const open = [...targets.values()].filter((row) => row.status === "open");
  const settled = open.length;
  await Promise.all(
    open.map((row) =>
      ctx.db.patch(row._id, {
        settledAt: now,
        settlementNote: note,
        status: "settled",
        updatedAt: now,
      }),
    ),
  );
  const fresh = await Promise.all([...targets.values()].map((row) => ctx.db.get(row._id)));
  const rejections = fresh.filter((row) => row !== null).map((row) => rejectionOut(row));
  return { alreadySettled: targets.size - settled, ok: true as const, rejections, settled };
};
