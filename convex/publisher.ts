// The publisher's database steps. The orchestration (X API calls, media uploads) runs on the Next.js server in
// src/lib/publish/publisher.ts; every step that must be atomic is one mutation here. Convex mutations are serializable,
// which gives the same guarantees the Postgres row locks did:
//  1. claim   queued -> claimed with a fresh lock token; only one run wins.
//  2. commit  right before each API call, re-check the request is still ours and live (Undo is a mutation too) and
//             insert xPosts(requestId, partIndex) as 'pending'. The pair is unique, so no run can send that part again.
//  3. unknown a call that may have reached X is never retried automatically (see the Next.js side).
import { v } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import { cfgValidator } from "./lib/config";
import {
  itemDoc,
  kvSet,
  patchDecisionsForRequest,
  patchThreadsForRequest,
  requestDoc,
  threadForRequest,
} from "./lib/db";
import type { Ctx, Item, Req, Thread } from "./lib/db";
import { emit, pieceOf, threadPiece } from "./lib/events";
import { threadPartValidator } from "./schema";
import { serverMutation, serverQuery } from "./lib/server";

const STALE_MS = 10 * 60_000;
const LIVE = ["claimed", "posting"];

const partRow = (ctx: Ctx, requestId: string, partIndex: number) =>
  ctx.db
    .query("xPosts")
    .withIndex("byRequestPart", (q) => q.eq("requestId", requestId).eq("partIndex", partIndex))
    .unique();

export const dueIds = serverQuery({
  args: { limit: v.number(), onlyId: v.optional(v.string()) },
  handler: async (ctx, { limit, onlyId }) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("requests")
      .withIndex("byStatus", (q) => q.eq("status", "queued").lte("runAt", now))
      .collect();
    return rows
      .filter(
        (row) => (row.kind === "post" || row.kind === "thread") && (!onlyId || row.id === onlyId),
      )
      .toSorted(
        (left, right) => (left.runAt ?? 0) - (right.runAt ?? 0) || left.createdAt - right.createdAt,
      )
      .slice(0, limit)
      .map((row) => row.id);
  },
});

export const request = serverQuery({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const row = await requestDoc(ctx, id);
    if (!row) {
      return null;
    }
    const thread = row.kind === "thread" ? await threadForRequest(ctx, id) : null;
    return { ...row, threadStarted: Boolean(thread?.parts.some((part) => part.tweetId)) };
  },
});

/** Moves an auto-scheduled post to a later slot, only while it is still waiting. */
export const respace = serverMutation({
  args: { id: v.string(), runAt: v.number(), why: v.string() },
  handler: async (ctx, { id, runAt, why }) => {
    const row = await requestDoc(ctx, id);
    if (row?.status !== "queued") {
      return false;
    }
    await ctx.db.patch(row._id, {
      result: `Moved to the next hot-hours slot: ${why}`,
      runAt,
      updatedAt: Date.now(),
    });
    await patchDecisionsForRequest(ctx, id, { scheduleAt: runAt, status: "scheduled" });
    return true;
  },
});

export const claim = serverMutation({
  args: { id: v.string(), token: v.string() },
  handler: async (ctx, { id, token }) => {
    const row = await requestDoc(ctx, id);
    const now = Date.now();
    if (row?.status !== "queued" || (row.runAt ?? 0) > now) {
      return null;
    }
    await ctx.db.patch(row._id, {
      attempts: row.attempts + 1,
      claimedAt: now,
      lockToken: token,
      status: "claimed",
      updatedAt: now,
    });
    const decisions = await ctx.db
      .query("decisions")
      .withIndex("byRequest", (q) => q.eq("requestId", id))
      .collect();
    await Promise.all(
      decisions
        .filter((decision) => decision.status === "queued" || decision.status === "scheduled")
        .map((decision) => ctx.db.patch(decision._id, { status: "posting", updatedAt: now })),
    );
    return requestDoc(ctx, id);
  },
});

export const existing = serverQuery({
  args: { partIndex: v.number(), requestId: v.string() },
  handler: (ctx, { partIndex, requestId }) => partRow(ctx, requestId, partIndex),
});

/** The newest first part with this caption from another request, within the dedupe window. */
export const sameCaption = serverQuery({
  args: { dry: v.boolean(), hash: v.string(), requestId: v.string(), since: v.number() },
  handler: async (ctx, { dry, hash, requestId, since }) => {
    const rows = await ctx.db
      .query("xPosts")
      .withIndex("byCaption", (q) => q.eq("captionHash", hash).gt("createdAt", since))
      .order("desc")
      .collect();
    return (
      rows.find((row) => row.requestId !== requestId && row.partIndex === 0 && row.dry === dry) ??
      null
    );
  },
});

export const mediaType = serverQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const row = await ctx.db
      .query("media")
      .withIndex("byKey", (q) => q.eq("key", key))
      .unique();
    return row?.contentType ?? null;
  },
});

export const itemMedia = serverQuery({
  args: { itemId: v.string() },
  handler: async (ctx, { itemId }) => {
    const item = await itemDoc(ctx, itemId);
    return item?.media ?? null;
  },
});

/** The commit point. After this returns 'go', Undo is refused and this part is never sent again by any run. */
export const commit = serverMutation({
  args: {
    dry: v.boolean(),
    hash: v.string(),
    label: v.string(),
    num: v.union(v.null(), v.number()),
    partIndex: v.number(),
    requestId: v.string(),
    token: v.string(),
  },
  handler: async (ctx, args) => {
    const row = await requestDoc(ctx, args.requestId);
    if (!row || row.lockToken !== args.token || !LIVE.includes(row.status)) {
      return "canceled" as const;
    }
    if (await partRow(ctx, args.requestId, args.partIndex)) {
      return "busy" as const;
    }
    const now = Date.now();
    await ctx.db.insert("xPosts", {
      captionHash: args.hash,
      createdAt: now,
      dry: args.dry,
      id: crypto.randomUUID(),
      num: args.num,
      partIndex: args.partIndex,
      requestId: args.requestId,
      status: "pending",
      updatedAt: now,
    });
    await ctx.db.patch(row._id, {
      claimedAt: now,
      result: args.label,
      status: "posting",
      updatedAt: now,
    });
    return "go" as const;
  },
});

export const sent = serverMutation({
  args: {
    partIndex: v.number(),
    requestId: v.string(),
    tweetId: v.string(),
    url: v.union(v.null(), v.string()),
  },
  handler: async (ctx, { partIndex, requestId, tweetId, url }) => {
    const row = await partRow(ctx, requestId, partIndex);
    if (row) {
      await ctx.db.patch(row._id, { status: "posted", tweetId, updatedAt: Date.now(), url });
    }
  },
});

/**
 * The call failed. `unknown` (it may have reached X) keeps the ledger row as 'unknown' so nothing resends it; anything
 * else means nothing went out, so the pending row goes and a retry is allowed.
 */
export const sendFailed = serverMutation({
  args: { error: v.string(), partIndex: v.number(), requestId: v.string(), unknown: v.boolean() },
  handler: async (ctx, { error, partIndex, requestId, unknown }) => {
    const row = await partRow(ctx, requestId, partIndex);
    if (!row) {
      return;
    }
    if (unknown) {
      await ctx.db.patch(row._id, {
        error: error.slice(0, 500),
        status: "unknown",
        updatedAt: Date.now(),
      });
    } else if (row.status === "pending") {
      await ctx.db.delete(row._id);
    }
  },
});

export const progress = serverMutation({
  args: { id: v.string(), result: v.string(), token: v.string() },
  handler: async (ctx, { id, result, token }) => {
    const row = await requestDoc(ctx, id);
    if (row && row.lockToken === token && LIVE.includes(row.status)) {
      await ctx.db.patch(row._id, {
        claimedAt: Date.now(),
        result,
        status: "posting",
        updatedAt: Date.now(),
      });
    }
  },
});

export const saveMediaIds = serverMutation({
  args: { id: v.string(), ids: v.array(v.string()) },
  handler: async (ctx, { id, ids }) => {
    const row = await requestDoc(ctx, id);
    if (row) {
      await ctx.db.patch(row._id, { xMediaIds: ids });
    }
  },
});

export const threadStart = serverMutation({
  args: { requestId: v.string() },
  handler: async (ctx, { requestId }) => {
    const thread = await threadForRequest(ctx, requestId);
    if (!thread) {
      return null;
    }
    await ctx.db.patch(thread._id, { status: "posting", updatedAt: Date.now() });
    return thread;
  },
});

export const threadSave = serverMutation({
  args: {
    parts: v.array(threadPartValidator),
    threadId: v.string(),
    url: v.optional(v.union(v.null(), v.string())),
  },
  handler: async (ctx, { parts, threadId, url }) => {
    const thread = await ctx.db
      .query("threads")
      .withIndex("byId", (q) => q.eq("id", threadId))
      .unique();
    if (thread) {
      const patch = { parts, updatedAt: Date.now() };
      await ctx.db.patch(thread._id, url === undefined ? patch : { ...patch, url });
    }
  },
});

export const partPosted = serverMutation({
  args: { id: v.string(), result: v.string(), xTweetId: v.union(v.null(), v.string()) },
  handler: async (ctx, { id, result, xTweetId }) => {
    const row = await requestDoc(ctx, id);
    if (row) {
      await ctx.db.patch(row._id, {
        claimedAt: Date.now(),
        result,
        updatedAt: Date.now(),
        xTweetId,
      });
    }
  },
});

/** Whom the posted event is about: the request's piece, or its thread. */
const postedPiece = (item: Item | null, thread: Thread | null) => {
  if (item) {
    return pieceOf(item);
  }
  return thread ? threadPiece(thread) : null;
};

const notifyPosted = async (ctx: MutationCtx, id: string, url: string | null, appUrl: string) => {
  const row = await requestDoc(ctx, id);
  if (!row) {
    return;
  }
  const item = row.itemId ? await itemDoc(ctx, row.itemId) : null;
  const thread = row.kind === "thread" ? await threadForRequest(ctx, id) : null;
  const piece = postedPiece(item, thread);
  if (piece) {
    await emit(ctx, "piece_posted", piece, { requestId: id, status: "posted", url }, appUrl);
  }
};

/** Recorded even if you hit Undo in the last moment: it is on X, so the app must say so. */
export const finish = serverMutation({
  args: {
    cfg: cfgValidator,
    id: v.string(),
    result: v.string(),
    tweetId: v.string(),
    url: v.union(v.null(), v.string()),
  },
  handler: async (ctx, { cfg, id, result, tweetId, url }) => {
    const row = await requestDoc(ctx, id);
    if (!row) {
      return "posted" as const;
    }
    const now = Date.now();
    await ctx.db.patch(row._id, {
      lockToken: null,
      postedAt: now,
      result,
      status: "posted",
      updatedAt: now,
      xTweetId: tweetId,
    });
    await patchDecisionsForRequest(ctx, id, {
      error: null,
      status: "posted",
      tweetUrl: url,
      xTweetId: tweetId,
    });
    if (row.kind === "thread") {
      const thread = await threadForRequest(ctx, id);
      await patchThreadsForRequest(ctx, id, { status: "posted", url: thread?.url ?? url });
    }
    await notifyPosted(ctx, id, url, cfg.appUrl);
    return "posted" as const;
  },
});

export const fail = serverMutation({
  args: { id: v.string(), message: v.string(), token: v.string() },
  handler: async (ctx, { id, message, token }) => {
    const row = await requestDoc(ctx, id);
    if (row?.lockToken !== token) {
      return "canceled" as const;
    }
    const text = message.slice(0, 1000);
    await ctx.db.patch(row._id, {
      lockToken: null,
      result: text,
      status: "failed",
      updatedAt: Date.now(),
    });
    await patchDecisionsForRequest(ctx, id, { error: text, status: "failed" }, ["posted"]);
    if (row.kind === "thread") {
      await patchThreadsForRequest(ctx, id, { status: "failed" });
    }
    return "failed" as const;
  },
});

export const requeue = serverMutation({
  args: {
    at: v.number(),
    id: v.string(),
    message: v.string(),
    refund: v.boolean(),
    token: v.string(),
  },
  handler: async (ctx, { at, id, message, refund, token }) => {
    const row = await requestDoc(ctx, id);
    if (!row || row.lockToken !== token || !LIVE.includes(row.status)) {
      return "canceled" as const;
    }
    await ctx.db.patch(row._id, {
      attempts: refund ? Math.max(row.attempts - 1, 0) : row.attempts,
      lockToken: null,
      result: message.slice(0, 1000),
      runAt: at,
      status: "queued",
      updatedAt: Date.now(),
    });
    await patchDecisionsForRequest(ctx, id, { scheduleAt: at, status: "scheduled" }, ["posted"]);
    if (row.kind === "thread") {
      await patchThreadsForRequest(ctx, id, { status: "queued" });
    }
    return refund ? ("partial" as const) : ("retry" as const);
  },
});

/** Settle one stale run: with a part in 'pending' the outcome is unknown and it fails, otherwise it is queued again. */
const sweepRow = async (ctx: MutationCtx, row: Req, now: number) => {
  const posts = await ctx.db
    .query("xPosts")
    .withIndex("byRequestPart", (q) => q.eq("requestId", row.id))
    .collect();
  const pending = posts.filter((post) => post.status === "pending");
  await Promise.all(
    pending.map((post) =>
      ctx.db.patch(post._id, {
        error: "publisher stopped mid-call",
        status: "unknown",
        updatedAt: now,
      }),
    ),
  );
  if (!pending.length) {
    await ctx.db.patch(row._id, {
      lockToken: null,
      result: "The publisher restarted, trying again",
      runAt: now,
      status: "queued",
      updatedAt: now,
    });
    return;
  }
  const message = "The publisher stopped while sending to X. Check X before retrying.";
  await ctx.db.patch(row._id, {
    lockToken: null,
    result: message,
    status: "failed",
    updatedAt: now,
  });
  await patchDecisionsForRequest(ctx, row.id, { error: message, status: "failed" }, ["posted"]);
  if (row.kind === "thread") {
    await patchThreadsForRequest(ctx, row.id, { status: "failed" });
  }
};

/** Runs that died mid-flight (timeout, crash): with a part in 'pending' the outcome is unknown, otherwise try again. */
export const sweepStale = serverMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const byStatus = await Promise.all(
      LIVE.map((status) =>
        ctx.db
          .query("requests")
          .withIndex("byStatus", (q) => q.eq("status", status))
          .collect(),
      ),
    );
    const stale = byStatus
      .flat()
      .filter(
        (row) =>
          (row.kind === "post" || row.kind === "thread") && (row.claimedAt ?? 0) < now - STALE_MS,
      );
    await Promise.all(stale.map((row) => sweepRow(ctx, row, now)));
    return stale.length;
  },
});

export const recordRun = serverMutation({
  args: { info: v.any() },
  handler: async (ctx, { info }) => {
    await kvSet(ctx, "publisher", info);
  },
});
