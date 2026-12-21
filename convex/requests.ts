// Owner actions on requests (Activity sheet) and the agent's side of edit and batch requests.
import { v } from "convex/values";
import type { JsonRecord } from "../src/lib/json";
import { cfgValidator } from "./lib/config";
import { fail, refKeys, requestDoc } from "./lib/db";
import {
  activity as activityOf,
  agentClaim,
  agentPending,
  agentStatus,
  cancelRequest,
  emitUndone,
  isPostKind,
  ledger as ledgerOf,
  newRequest,
  reorder as reorderPosts,
  requestStatus,
  reschedule,
  retryRequest,
} from "./lib/requests";
import { serverMutation, serverQuery } from "./lib/server";

export const action = serverMutation({
  args: { action: v.string(), cfg: cfgValidator, id: v.string(), scheduleAt: v.optional(v.any()) },
  handler: async (ctx, { action: name, cfg, id, scheduleAt }) => {
    if (name === "cancel") {
      const before = await requestDoc(ctx, id);
      const result = await cancelRequest(ctx, id);
      if (!("error" in result) && before && isPostKind(before.kind) && !result.stopped) {
        await emitUndone(ctx, before.itemId, id, cfg.appUrl);
      }
      return result;
    }
    const row = await requestDoc(ctx, id);
    if (!row) {
      return fail("unknown request", 404);
    }
    if (name === "retry") {
      return retryRequest(ctx, row);
    }
    if (name === "reschedule" && isPostKind(row.kind)) {
      return reschedule(ctx, row, scheduleAt);
    }
    return fail("unknown action");
  },
});

/** Agent cancel: same rules as the owner's Undo. */
export const cancel = serverMutation({
  args: { id: v.string() },
  handler: (ctx, { id }) => cancelRequest(ctx, id),
});

export const activity = serverQuery({ args: {}, handler: (ctx) => activityOf(ctx) });

export const reorder = serverMutation({
  args: { ids: v.any() },
  handler: (ctx, { ids }) => reorderPosts(ctx, ids),
});

export const batch = serverMutation({
  args: { count: v.number(), images: v.any(), text: v.string() },
  handler: async (ctx, { count, images, text }) => {
    const refs = refKeys(images);
    const payload: JsonRecord = { count, text };
    if (refs.length) {
      payload.images = refs;
    }
    const requestId = await newRequest(ctx, { itemId: null, kind: "batch", payload });
    return { ok: true as const, relay: true, requestId };
  },
});

export const pending = serverQuery({
  args: { appUrl: v.string() },
  handler: (ctx, { appUrl }) => agentPending(ctx, appUrl),
});

export const claim = serverMutation({
  args: { id: v.string() },
  handler: (ctx, { id }) => agentClaim(ctx, id),
});

export const report = serverMutation({
  args: { body: v.any() },
  handler: (ctx, { body }) => agentStatus(ctx, body ?? {}),
});

export const get = serverQuery({
  args: { id: v.string() },
  handler: (ctx, { id }) => requestStatus(ctx, id),
});

export const ledger = serverQuery({ args: {}, handler: (ctx) => ledgerOf(ctx) });

/** For the pipeline webhook relay (PIPELINE_WEBHOOK_URL): a queued edit or batch request with its piece. */
export const forRelay = serverQuery({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const row = await requestDoc(ctx, id);
    if (row?.status !== "queued" || !(row.kind === "edit" || row.kind === "batch")) {
      return null;
    }
    const item = row.itemId
      ? await ctx.db
          .query("items")
          .withIndex("byId", (q) => q.eq("id", row.itemId ?? ""))
          .unique()
      : null;
    return {
      id: row.id,
      kind: row.kind,
      num: item?.num ?? null,
      payload: row.payload ?? {},
      title: item?.title ?? null,
    };
  },
});

export const relayed = serverMutation({
  args: { error: v.optional(v.string()), id: v.string() },
  handler: async (ctx, { error, id }) => {
    const row = await requestDoc(ctx, id);
    if (!row) {
      return;
    }
    if (error) {
      await ctx.db.patch(row._id, {
        result: `Webhook failed, retrying: ${error}`.slice(0, 300),
        updatedAt: Date.now(),
      });
    } else if (row.status === "queued") {
      await ctx.db.patch(row._id, { status: "sent", updatedAt: Date.now() });
    }
  },
});

/** Cron: edit and batch requests the relay hasn't delivered yet (failed or never ran), oldest first. */
export const unrelayed = serverQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("requests")
      .withIndex("byStatus", (q) => q.eq("status", "queued"))
      .collect();
    return rows
      .filter(
        (row) =>
          (row.kind === "edit" || row.kind === "batch") && row.createdAt < Date.now() - 60_000,
      )
      .slice(0, 10)
      .map((row) => row.id);
  },
});
