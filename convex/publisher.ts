// The publisher's database steps. The orchestration (X API calls, media uploads) runs on the Next.js server; every step
// that must be atomic is one mutation here. Convex mutations are serializable, which gives the same guarantees the
// Postgres row locks did:
//  1. claim   queued -> claimed with a fresh lock token; only one run wins.
//  2. commit  right before each API call, re-check the request is still ours and live (Undo is a mutation too) and
//             insert xPosts(requestId, partIndex) as 'pending'. The pair is unique, so no run can send that part again.
//  3. unknown a call that may have reached X is never retried automatically (see the Next.js side).
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import { mutation, query } from "./_generated/server";
import { cfgValidator } from "./lib/config";
import {
  filled,
  itemDoc,
  kvSet,
  newId,
  now,
  patchDecisionsForRequest,
  patchThreadsForRequest,
  requestDoc,
  threadForRequest,
} from "./lib/db";
import type { Item, Req, Thread } from "./lib/db";
import { asServer, runMutation, runQuery } from "./lib/effect/run";
import { read, write } from "./lib/effect/services";
import { emit, pieceOf, threadPiece } from "./lib/events";
import { jsonOf } from "./lib/json";
import { threadPartValidator } from "./schema";

const STALE_MS = 10 * 60_000;
const LIVE = ["claimed", "posting"];

const isPostKind = (kind: string) => kind === "post" || kind === "thread";

/** Waiting posts first by run time, then by creation. */
const byRunAt = (left: Req, right: Req) =>
  (left.runAt ?? 0) - (right.runAt ?? 0) || left.createdAt - right.createdAt;

const partRow = (requestId: string, partIndex: number) =>
  read((ctx) =>
    ctx.db
      .query("xPosts")
      .withIndex("byRequestPart", (q) => q.eq("requestId", requestId).eq("partIndex", partIndex))
      .unique(),
  );

const dueRequestIds = Effect.fn("Publisher.dueIds")(function* (limit: number, onlyId?: string) {
  const at = yield* now;
  const rows = yield* read((ctx) =>
    ctx.db
      .query("requests")
      .withIndex("byStatus", (q) => q.eq("status", "queued").lte("runAt", at))
      .collect(),
  );
  return rows
    .filter((row) => isPostKind(row.kind) && (!filled(onlyId) || row.id === onlyId))
    .toSorted(byRunAt)
    .slice(0, limit)
    .map((row) => row.id);
});

const requestWithThread = Effect.fn("Publisher.request")(function* (id: string) {
  const row = yield* requestDoc(id);
  if (row === null) {
    return null;
  }
  const thread = row.kind === "thread" ? yield* threadForRequest(id) : null;
  return {
    ...row,
    threadStarted: thread?.parts.some((part) => filled(part.tweetId)) ?? false,
  };
});

interface Respace {
  readonly id: string;
  readonly runAt: number;
  readonly why: string;
}

/** Moves an auto-scheduled post to a later slot, only while it is still waiting. */
const respaceRequest = Effect.fn("Publisher.respace")(function* ({ id, runAt, why }: Respace) {
  const row = yield* requestDoc(id);
  if (row?.status !== "queued") {
    return false;
  }
  const updatedAt = yield* now;
  yield* write((ctx) =>
    ctx.db.patch(row._id, {
      // back to a plain waiting post, so a new gap may move it (lib/schedule/spacing.ts)
      claimedAt: null,
      result: `Moved to the next hot-hours slot: ${why}`,
      runAt,
      updatedAt,
    }),
  );
  yield* patchDecisionsForRequest(id, { scheduleAt: runAt, status: "scheduled" });
  return true;
});

const claimRequest = Effect.fn("Publisher.claim")(function* (id: string, token: string) {
  const row = yield* requestDoc(id);
  const at = yield* now;
  if (row?.status !== "queued" || (row.runAt ?? 0) > at) {
    return null;
  }
  yield* write((ctx) =>
    ctx.db.patch(row._id, {
      attempts: row.attempts + 1,
      claimedAt: at,
      lockToken: token,
      status: "claimed",
      updatedAt: at,
    }),
  );
  const decisions = yield* read((ctx) =>
    ctx.db
      .query("decisions")
      .withIndex("byRequest", (q) => q.eq("requestId", id))
      .collect(),
  );
  yield* Effect.forEach(
    decisions.filter((decision) => decision.status === "queued" || decision.status === "scheduled"),
    (decision) => write((ctx) => ctx.db.patch(decision._id, { status: "posting", updatedAt: at })),
    { discard: true },
  );
  return yield* requestDoc(id);
});

interface CaptionAsk {
  readonly dry: boolean;
  readonly hash: string;
  readonly requestId: string;
  readonly since: number;
}

/** The newest first part with this caption from another request, within the dedupe window. */
const sameCaptionPost = Effect.fn("Publisher.sameCaption")(function* ({
  dry,
  hash,
  requestId,
  since,
}: CaptionAsk) {
  const rows = yield* read((ctx) =>
    ctx.db
      .query("xPosts")
      .withIndex("byCaption", (q) => q.eq("captionHash", hash).gt("createdAt", since))
      .order("desc")
      .collect(),
  );
  return (
    rows.find((row) => row.requestId !== requestId && row.partIndex === 0 && row.dry === dry) ??
    null
  );
});

const mediaTypeOf = Effect.fn("Publisher.mediaType")(function* (key: string) {
  const row = yield* read((ctx) =>
    ctx.db
      .query("media")
      .withIndex("byKey", (q) => q.eq("key", key))
      .unique(),
  );
  return row?.contentType ?? null;
});

const itemMediaOf = Effect.fn("Publisher.itemMedia")(function* (itemId: string) {
  const item = yield* itemDoc(itemId);
  return item?.media ?? null;
});

interface Commit {
  readonly dry: boolean;
  readonly hash: string;
  readonly label: string;
  readonly num: number | null;
  readonly partIndex: number;
  readonly requestId: string;
  readonly token: string;
}

/** The commit point. After this returns 'go', Undo is refused and this part is never sent again by any run. */
const commitPart = Effect.fn("Publisher.commit")(function* (args: Commit) {
  const row = yield* requestDoc(args.requestId);
  if (row === null || row.lockToken !== args.token || !LIVE.includes(row.status)) {
    return "canceled" as const;
  }
  if ((yield* partRow(args.requestId, args.partIndex)) !== null) {
    return "busy" as const;
  }
  const at = yield* now;
  const id = yield* newId;
  yield* write((ctx) =>
    ctx.db.insert("xPosts", {
      captionHash: args.hash,
      createdAt: at,
      dry: args.dry,
      id,
      num: args.num,
      partIndex: args.partIndex,
      requestId: args.requestId,
      status: "pending",
      updatedAt: at,
    }),
  );
  yield* write((ctx) =>
    ctx.db.patch(row._id, { claimedAt: at, result: args.label, status: "posting", updatedAt: at }),
  );
  return "go" as const;
});

interface Sent {
  readonly partIndex: number;
  readonly requestId: string;
  readonly tweetId: string;
  readonly url: string | null;
}

const markSent = Effect.fn("Publisher.sent")(function* ({
  partIndex,
  requestId,
  tweetId,
  url,
}: Sent) {
  const row = yield* partRow(requestId, partIndex);
  if (row !== null) {
    const updatedAt = yield* now;
    yield* write((ctx) => ctx.db.patch(row._id, { status: "posted", tweetId, updatedAt, url }));
  }
});

interface SendFailure {
  readonly error: string;
  readonly partIndex: number;
  readonly requestId: string;
  readonly unknown: boolean;
}

/**
 * The call failed. `unknown` (it may have reached X) keeps the ledger row as 'unknown' so nothing resends it; anything
 * else means nothing went out, so the pending row goes and a retry is allowed.
 */
const markSendFailed = Effect.fn("Publisher.sendFailed")(function* ({
  error,
  partIndex,
  requestId,
  unknown,
}: SendFailure) {
  const row = yield* partRow(requestId, partIndex);
  if (row === null) {
    return;
  }
  if (unknown) {
    const updatedAt = yield* now;
    yield* write((ctx) =>
      ctx.db.patch(row._id, { error: error.slice(0, 500), status: "unknown", updatedAt }),
    );
  } else if (row.status === "pending") {
    yield* write((ctx) => ctx.db.delete(row._id));
  }
});

const recordProgress = Effect.fn("Publisher.progress")(function* (
  id: string,
  result: string,
  token: string,
) {
  const row = yield* requestDoc(id);
  if (row !== null && row.lockToken === token && LIVE.includes(row.status)) {
    const at = yield* now;
    yield* write((ctx) =>
      ctx.db.patch(row._id, { claimedAt: at, result, status: "posting", updatedAt: at }),
    );
  }
});

const saveRequestMediaIds = Effect.fn("Publisher.saveMediaIds")(function* (
  id: string,
  ids: string[],
) {
  const row = yield* requestDoc(id);
  if (row !== null) {
    yield* write((ctx) => ctx.db.patch(row._id, { xMediaIds: ids }));
  }
});

const startThread = Effect.fn("Publisher.threadStart")(function* (requestId: string) {
  const thread = yield* threadForRequest(requestId);
  if (thread === null) {
    return null;
  }
  const updatedAt = yield* now;
  yield* write((ctx) => ctx.db.patch(thread._id, { status: "posting", updatedAt }));
  return thread;
});

interface ThreadSave {
  readonly parts: Thread["parts"];
  readonly threadId: string;
  readonly url?: string | null;
}

const saveThread = Effect.fn("Publisher.threadSave")(function* ({
  parts,
  threadId,
  url,
}: ThreadSave) {
  const thread = yield* read((ctx) =>
    ctx.db
      .query("threads")
      .withIndex("byId", (q) => q.eq("id", threadId))
      .unique(),
  );
  if (thread !== null) {
    const patch = { parts, updatedAt: yield* now };
    yield* write((ctx) => ctx.db.patch(thread._id, url === undefined ? patch : { ...patch, url }));
  }
});

const recordPartPosted = Effect.fn("Publisher.partPosted")(function* (
  id: string,
  result: string,
  xTweetId: string | null,
) {
  const row = yield* requestDoc(id);
  if (row !== null) {
    const at = yield* now;
    yield* write((ctx) =>
      ctx.db.patch(row._id, { claimedAt: at, result, updatedAt: at, xTweetId }),
    );
  }
});

/** Whom the posted event is about: the request's piece, or its thread. */
const postedPiece = (item: Item | null, thread: Thread | null) => {
  if (item !== null) {
    return pieceOf(item);
  }
  return thread === null ? null : threadPiece(thread);
};

const notifyPosted = Effect.fn("Publisher.notifyPosted")(function* (
  id: string,
  url: string | null,
  appUrl: string,
) {
  const row = yield* requestDoc(id);
  if (row === null) {
    return;
  }
  const item = filled(row.itemId) ? yield* itemDoc(row.itemId) : null;
  const thread = row.kind === "thread" ? yield* threadForRequest(id) : null;
  const piece = postedPiece(item, thread);
  if (piece !== null) {
    yield* emit("piece_posted", piece, { requestId: id, status: "posted", url }, appUrl);
  }
});

/**
 * Self-serve X API plans refuse quote posts: park the claimed single post for the owner to post in the X app.
 * Never writes an xPosts ledger row, so Undo and drop-quote still work, and the API never sends this caption as a quote.
 */
const handOffQuoteRequest = Effect.fn("Publisher.handOffQuote")(function* (
  id: string,
  token: string,
  appUrl: string,
) {
  const row = yield* requestDoc(id);
  if (row === null || row.lockToken !== token || !LIVE.includes(row.status)) {
    return "canceled" as const;
  }
  if (row.kind !== "post") {
    return "canceled" as const;
  }
  const at = yield* now;
  const result = "Waiting for you to post the quote in X";
  yield* write((ctx) =>
    ctx.db.patch(row._id, {
      lockToken: null,
      result,
      status: "awaiting_owner",
      updatedAt: at,
    }),
  );
  yield* patchDecisionsForRequest(id, { error: null, status: "awaiting_owner" }, ["posted"]);
  const item = filled(row.itemId) ? yield* itemDoc(row.itemId) : null;
  if (item !== null) {
    yield* emit("quote_ready", pieceOf(item), { requestId: id, status: "awaiting_owner" }, appUrl);
  }
  return "awaiting_owner" as const;
});

interface Finish {
  readonly appUrl: string;
  readonly id: string;
  readonly result: string;
  readonly tweetId: string;
  readonly url: string | null;
}

/** Recorded even if you hit Undo in the last moment: it is on X, so the app must say so. */
const finishRequest = Effect.fn("Publisher.finish")(function* ({
  appUrl,
  id,
  result,
  tweetId,
  url,
}: Finish) {
  const row = yield* requestDoc(id);
  if (row === null) {
    return "posted" as const;
  }
  const at = yield* now;
  yield* write((ctx) =>
    ctx.db.patch(row._id, {
      lockToken: null,
      postedAt: at,
      result,
      status: "posted",
      updatedAt: at,
      xTweetId: tweetId,
    }),
  );
  yield* patchDecisionsForRequest(id, {
    error: null,
    status: "posted",
    tweetUrl: url,
    xTweetId: tweetId,
  });
  if (row.kind === "thread") {
    const thread = yield* threadForRequest(id);
    yield* patchThreadsForRequest(id, { status: "posted", url: thread?.url ?? url });
  }
  yield* notifyPosted(id, url, appUrl);
  return "posted" as const;
});

const failRequest = Effect.fn("Publisher.fail")(function* (
  id: string,
  message: string,
  token: string,
) {
  const row = yield* requestDoc(id);
  if (row?.lockToken !== token) {
    return "canceled" as const;
  }
  const text = message.slice(0, 1000);
  const updatedAt = yield* now;
  yield* write((ctx) =>
    ctx.db.patch(row._id, { lockToken: null, result: text, status: "failed", updatedAt }),
  );
  yield* patchDecisionsForRequest(id, { error: text, status: "failed" }, ["posted"]);
  if (row.kind === "thread") {
    yield* patchThreadsForRequest(id, { status: "failed" });
  }
  return "failed" as const;
});

interface Requeue {
  readonly at: number;
  readonly id: string;
  readonly message: string;
  readonly refund: boolean;
  readonly token: string;
}

const requeueRequest = Effect.fn("Publisher.requeue")(function* ({
  at,
  id,
  message,
  refund,
  token,
}: Requeue) {
  const row = yield* requestDoc(id);
  if (row === null || row.lockToken !== token || !LIVE.includes(row.status)) {
    return "canceled" as const;
  }
  const updatedAt = yield* now;
  yield* write((ctx) =>
    ctx.db.patch(row._id, {
      attempts: refund ? Math.max(row.attempts - 1, 0) : row.attempts,
      lockToken: null,
      result: message.slice(0, 1000),
      runAt: at,
      status: "queued",
      updatedAt,
    }),
  );
  yield* patchDecisionsForRequest(id, { scheduleAt: at, status: "scheduled" }, ["posted"]);
  if (row.kind === "thread") {
    yield* patchThreadsForRequest(id, { status: "queued" });
  }
  return refund ? ("partial" as const) : ("retry" as const);
});

/** Settle one stale run: with a part in 'pending' the outcome is unknown and it fails, otherwise it is queued again. */
const sweepRow = Effect.fn("Publisher.sweepRow")(function* (row: Req, at: number) {
  const posts = yield* read((ctx) =>
    ctx.db
      .query("xPosts")
      .withIndex("byRequestPart", (q) => q.eq("requestId", row.id))
      .collect(),
  );
  const pending = posts.filter((post) => post.status === "pending");
  yield* Effect.forEach(
    pending,
    (post) =>
      write((ctx) =>
        ctx.db.patch(post._id, {
          error: "publisher stopped mid-call",
          status: "unknown",
          updatedAt: at,
        }),
      ),
    { discard: true },
  );
  if (pending.length === 0) {
    yield* write((ctx) =>
      ctx.db.patch(row._id, {
        lockToken: null,
        result: "The publisher restarted, trying again",
        runAt: at,
        status: "queued",
        updatedAt: at,
      }),
    );
    return;
  }
  const message = "The publisher stopped while sending to X. Check X before retrying.";
  yield* write((ctx) =>
    ctx.db.patch(row._id, { lockToken: null, result: message, status: "failed", updatedAt: at }),
  );
  yield* patchDecisionsForRequest(row.id, { error: message, status: "failed" }, ["posted"]);
  if (row.kind === "thread") {
    yield* patchThreadsForRequest(row.id, { status: "failed" });
  }
});

/** Runs that died mid-flight (timeout, crash): with a part in 'pending' the outcome is unknown, otherwise try again. */
const sweepStaleRuns = Effect.gen(function* () {
  const at = yield* now;
  const byStatus = yield* Effect.forEach(
    LIVE,
    (status) =>
      read((ctx) =>
        ctx.db
          .query("requests")
          .withIndex("byStatus", (q) => q.eq("status", status))
          .collect(),
      ),
    { concurrency: "unbounded" },
  );
  const stale = byStatus
    .flat()
    .filter((row) => isPostKind(row.kind) && (row.claimedAt ?? 0) < at - STALE_MS);
  yield* Effect.forEach(stale, (row) => sweepRow(row, at), { discard: true });
  return stale.length;
});

export const dueIds = query({
  args: { limit: v.number(), onlyId: v.optional(v.string()), secret: v.string() },
  handler: (ctx, { limit, onlyId, secret }) =>
    runQuery(ctx, asServer(secret, dueRequestIds(limit, onlyId))),
});

export const request = query({
  args: { id: v.string(), secret: v.string() },
  handler: (ctx, { id, secret }) => runQuery(ctx, asServer(secret, requestWithThread(id))),
});

export const respace = mutation({
  args: { id: v.string(), runAt: v.number(), secret: v.string(), why: v.string() },
  handler: (ctx, { secret, ...move }) => runMutation(ctx, asServer(secret, respaceRequest(move))),
});

export const claim = mutation({
  args: { id: v.string(), secret: v.string(), token: v.string() },
  handler: (ctx, { id, secret, token }) =>
    runMutation(ctx, asServer(secret, claimRequest(id, token))),
});

export const existing = query({
  args: { partIndex: v.number(), requestId: v.string(), secret: v.string() },
  handler: (ctx, { partIndex, requestId, secret }) =>
    runQuery(ctx, asServer(secret, partRow(requestId, partIndex))),
});

/** The newest first part with this caption from another request, within the dedupe window. */
export const sameCaption = query({
  args: {
    dry: v.boolean(),
    hash: v.string(),
    requestId: v.string(),
    secret: v.string(),
    since: v.number(),
  },
  handler: (ctx, { secret, ...ask }) => runQuery(ctx, asServer(secret, sameCaptionPost(ask))),
});

export const mediaType = query({
  args: { key: v.string(), secret: v.string() },
  handler: (ctx, { key, secret }) => runQuery(ctx, asServer(secret, mediaTypeOf(key))),
});

export const itemMedia = query({
  args: { itemId: v.string(), secret: v.string() },
  handler: (ctx, { itemId, secret }) => runQuery(ctx, asServer(secret, itemMediaOf(itemId))),
});

/** The commit point. After this returns 'go', Undo is refused and this part is never sent again by any run. */
export const commit = mutation({
  args: {
    dry: v.boolean(),
    hash: v.string(),
    label: v.string(),
    num: v.union(v.null(), v.number()),
    partIndex: v.number(),
    requestId: v.string(),
    secret: v.string(),
    token: v.string(),
  },
  handler: (ctx, { secret, ...args }) => runMutation(ctx, asServer(secret, commitPart(args))),
});

export const sent = mutation({
  args: {
    partIndex: v.number(),
    requestId: v.string(),
    secret: v.string(),
    tweetId: v.string(),
    url: v.union(v.null(), v.string()),
  },
  handler: (ctx, { secret, ...part }) => runMutation(ctx, asServer(secret, markSent(part))),
});

export const sendFailed = mutation({
  args: {
    error: v.string(),
    partIndex: v.number(),
    requestId: v.string(),
    secret: v.string(),
    unknown: v.boolean(),
  },
  handler: (ctx, { secret, ...failure }) =>
    runMutation(ctx, asServer(secret, markSendFailed(failure))),
});

export const progress = mutation({
  args: { id: v.string(), result: v.string(), secret: v.string(), token: v.string() },
  handler: (ctx, { id, result, secret, token }) =>
    runMutation(ctx, asServer(secret, recordProgress(id, result, token))),
});

export const saveMediaIds = mutation({
  args: { id: v.string(), ids: v.array(v.string()), secret: v.string() },
  handler: (ctx, { id, ids, secret }) =>
    runMutation(ctx, asServer(secret, saveRequestMediaIds(id, ids))),
});

export const threadStart = mutation({
  args: { requestId: v.string(), secret: v.string() },
  handler: (ctx, { requestId, secret }) =>
    runMutation(ctx, asServer(secret, startThread(requestId))),
});

export const threadSave = mutation({
  args: {
    parts: v.array(threadPartValidator),
    secret: v.string(),
    threadId: v.string(),
    url: v.optional(v.union(v.null(), v.string())),
  },
  handler: (ctx, { secret, ...save }) => runMutation(ctx, asServer(secret, saveThread(save))),
});

export const partPosted = mutation({
  args: {
    id: v.string(),
    result: v.string(),
    secret: v.string(),
    xTweetId: v.union(v.null(), v.string()),
  },
  handler: (ctx, { id, result, secret, xTweetId }) =>
    runMutation(ctx, asServer(secret, recordPartPosted(id, result, xTweetId))),
});

/** Recorded even if you hit Undo in the last moment: it is on X, so the app must say so. */
export const finish = mutation({
  args: {
    cfg: cfgValidator,
    id: v.string(),
    result: v.string(),
    secret: v.string(),
    tweetId: v.string(),
    url: v.union(v.null(), v.string()),
  },
  handler: (ctx, { cfg, secret, ...posted }) =>
    runMutation(ctx, asServer(secret, finishRequest({ ...posted, appUrl: cfg.appUrl }))),
});

export const fail = mutation({
  args: { id: v.string(), message: v.string(), secret: v.string(), token: v.string() },
  handler: (ctx, { id, message, secret, token }) =>
    runMutation(ctx, asServer(secret, failRequest(id, message, token))),
});

/** Park a claimed quote post for the owner; never calls X. */
export const handOffQuote = mutation({
  args: { cfg: cfgValidator, id: v.string(), secret: v.string(), token: v.string() },
  handler: (ctx, { cfg, id, secret, token }) =>
    runMutation(ctx, asServer(secret, handOffQuoteRequest(id, token, cfg.appUrl))),
});

export const requeue = mutation({
  args: {
    at: v.number(),
    id: v.string(),
    message: v.string(),
    refund: v.boolean(),
    secret: v.string(),
    token: v.string(),
  },
  handler: (ctx, { secret, ...ask }) => runMutation(ctx, asServer(secret, requeueRequest(ask))),
});

/** Runs that died mid-flight (timeout, crash): with a part in 'pending' the outcome is unknown, otherwise try again. */
export const sweepStale = mutation({
  args: { secret: v.string() },
  handler: (ctx, { secret }) => runMutation(ctx, asServer(secret, sweepStaleRuns)),
});

export const recordRun = mutation({
  args: { info: v.any(), secret: v.string() },
  handler: (ctx, { info, secret }) =>
    runMutation(ctx, asServer(secret, kvSet("publisher", jsonOf(info) ?? null))),
});
