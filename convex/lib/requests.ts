// Requests: posts and threads waiting for the publisher, and edit/batch requests waiting for the agent.
import { field, isList, isText, optionalText, record } from "../../src/lib/json";
import type { Json, JsonRecord } from "../../src/lib/json";
import type { MutationCtx } from "../_generated/server";
import {
  deleteDecision,
  decisionDoc,
  decisionsForRequest,
  fail,
  FAR_MS,
  isFail,
  iso,
  itemDoc,
  itemsById,
  mediaPath,
  patchDecisionsForRequest,
  patchThreadsForRequest,
  requestDoc,
  threadForRequest,
} from "./db";
import type { Ctx, Fail, Item, Req } from "./db";
import { emit, pieceOf } from "./events";

export const IN_FLIGHT = ["queued", "claimed", "posting"];
export const OPEN_AGENT = ["queued", "sent", "claimed", "working"];
export const isPostKind = (kind: string) => kind === "post" || kind === "thread";

interface NewRequest {
  idempotencyKey?: string | null;
  itemId: string | null;
  kind: string;
  payload: JsonRecord;
  runAt?: number | null;
  scheduleMode?: "at" | "auto" | "now" | null;
}

export const newRequest = async (ctx: MutationCtx, request: NewRequest) => {
  const id = crypto.randomUUID();
  const now = Date.now();
  await ctx.db.insert("requests", {
    attempts: 0,
    createdAt: now,
    id,
    idempotencyKey: request.idempotencyKey ?? null,
    itemId: request.itemId,
    kind: request.kind,
    payload: request.payload,
    runAt: request.runAt ?? now,
    scheduleMode: request.scheduleMode ?? null,
    status: "queued",
    updatedAt: now,
  });
  return id;
};

const xPostsFor = (ctx: Ctx, requestId: string) =>
  ctx.db
    .query("xPosts")
    .withIndex("byRequestPart", (q) => q.eq("requestId", requestId))
    .collect();

export type CancelResult = Fail | { ok: true; of?: number; stopped?: boolean; up?: number };

const stopThread = async (
  ctx: MutationCtx,
  request: Req,
  up: number,
  of: number,
): Promise<CancelResult> => {
  const message = `Stopped by you: ${up} of ${of} posts are up. Retry finishes the rest.`;
  await ctx.db.patch(request._id, {
    lockToken: null,
    result: message,
    status: "failed",
    updatedAt: Date.now(),
  });
  await patchDecisionsForRequest(ctx, request.id, { error: message, status: "failed" }, ["posted"]);
  await patchThreadsForRequest(ctx, request.id, { status: "failed" });
  return { of, ok: true, stopped: true, up };
};

/**
 * Undo works until the post is handed to X: queued, claimed, or uploading media. Once the publisher has written its
 * ledger row for the API call, it is too late. Mutations are serializable, so this cannot race the publisher's commit.
 * A thread with parts already up stops instead.
 */
/**
 * What stops a plain cancel of a post or thread already partly handed to X: a refusal, or (a thread with parts up
 * while still running) the thread stopped where it is. Null when nothing does.
 */
const partlyPosted = async (
  ctx: MutationCtx,
  request: Req,
  inFlight: boolean,
): Promise<CancelResult | null> => {
  if (isPostKind(request.kind)) {
    const posts = await xPostsFor(ctx, request.id);
    if (posts.some((row) => row.status === "pending")) {
      return fail("it is being sent to X right now, too late to undo", 409);
    }
    if (request.kind === "post" && posts.some((row) => row.status === "posted")) {
      return fail("already posted", 409);
    }
  }
  if (request.kind !== "thread") {
    return null;
  }
  const thread = await threadForRequest(ctx, request.id);
  const parts = thread?.parts ?? [];
  const up = parts.filter((part) => part.tweetId || part.url).length;
  if (!up) {
    return null;
  }
  if (!inFlight) {
    return fail("part of this thread is already on X, use Retry to finish it", 409);
  }
  return stopThread(ctx, request, up, parts.length);
};

export const cancelRequest = async (ctx: MutationCtx, id: string): Promise<CancelResult> => {
  const request = await requestDoc(ctx, id);
  if (!request) {
    return fail("unknown request", 404);
  }
  const isPost = isPostKind(request.kind);
  const inFlight = IN_FLIGHT.includes(request.status);
  const cancellable = isPost
    ? inFlight || request.status === "failed"
    : request.status === "queued";
  if (!cancellable) {
    return fail(request.status === "posted" ? "already posted" : "already started", 409);
  }
  const blocked = await partlyPosted(ctx, request, inFlight);
  if (blocked) {
    return blocked;
  }
  await ctx.db.patch(request._id, { lockToken: null, status: "canceled", updatedAt: Date.now() });
  if (request.kind === "post" && request.itemId) {
    // keep the text you wrote
    const caption = String(request.payload?.caption ?? "");
    const item = await itemDoc(ctx, request.itemId);
    if (caption && item) {
      await ctx.db.patch(item._id, { caption });
    }
  }
  const decisions = await decisionsForRequest(ctx, request.id);
  await Promise.all(decisions.map((decision) => deleteDecision(ctx, decision)));
  if (request.kind === "thread") {
    await patchThreadsForRequest(ctx, request.id, { requestId: null, status: "draft" });
  }
  return { ok: true };
};

const parseTime = (value: Json | undefined) => {
  const at = new Date(String(value ?? "")).getTime();
  if (Number.isNaN(at)) {
    return fail("bad schedule time");
  }
  if (at - Date.now() > FAR_MS) {
    return fail("that time is more than 60 days out, check the year");
  }
  return at;
};

export const reschedule = async (ctx: MutationCtx, request: Req, value: Json | undefined) => {
  const at = parseTime(value);
  if (isFail(at)) {
    return at;
  }
  if (request.status !== "queued") {
    return fail("already started", 409);
  }
  await ctx.db.patch(request._id, { runAt: at, scheduleMode: "at", updatedAt: Date.now() });
  await patchDecisionsForRequest(ctx, request.id, { scheduleAt: at, status: "scheduled" });
  return { ok: true as const };
};

export const retryRequest = async (ctx: MutationCtx, request: Req) => {
  if (request.status !== "failed") {
    return fail("only failed requests can be retried", 409);
  }
  const now = Date.now();
  await ctx.db.patch(request._id, {
    lockToken: null,
    result: null,
    runAt: now,
    status: "queued",
    updatedAt: now,
  });
  // Retry is you saying you checked X: parts whose outcome was unknown may be sent again. Parts known to be up never are.
  const posts = await xPostsFor(ctx, request.id);
  const unknown = posts.filter((row) => row.status === "unknown");
  await Promise.all(unknown.map((row) => ctx.db.delete(row._id)));
  if (isPostKind(request.kind)) {
    await patchDecisionsForRequest(ctx, request.id, { error: null, status: "queued" }, ["posted"]);
  }
  if (request.kind === "thread") {
    await patchThreadsForRequest(ctx, request.id, { status: "queued" });
  }
  return { ok: true as const };
};

/**
 * A regenerated card is back: the agent republished it, or marked its edit request done. In one mutation the edit
 * decision goes, the card is tagged Updated and moves to the top of the swipe queue, and every open edit request for
 * it is closed. Returns false when the item has nothing waiting on a revision.
 */
export const landRevision = async (ctx: MutationCtx, itemId: string, result: string) => {
  const item = await itemDoc(ctx, itemId);
  if (!item) {
    return false;
  }
  const decision = await decisionDoc(ctx, itemId);
  const requests = await ctx.db
    .query("requests")
    .withIndex("byItem", (q) => q.eq("itemId", itemId))
    .collect();
  const open = requests.filter((row) => row.kind === "edit" && OPEN_AGENT.includes(row.status));
  if (decision?.status !== "edit" && !open.length) {
    return false;
  }
  const now = Date.now();
  await Promise.all(
    open.map((row) =>
      ctx.db.patch(row._id, { result: row.result ?? result, status: "done", updatedAt: now }),
    ),
  );
  if (decision?.status === "edit") {
    await deleteDecision(ctx, decision);
  }
  await ctx.db.patch(item._id, {
    decided: false,
    deferredAt: null,
    edited: true,
    restoredAt: now,
    updatedAt: now,
  });
  return true;
};

/** The first part of a thread request's payload that comes from a draft, by item id. */
const firstItemOf = (row: Req) => {
  const parts: Json | undefined = row.payload?.parts;
  const ids = (isList(parts) ? parts : []).map((part) => field(part, "itemId"));
  return ids.find((id) => isText(id) && id) ?? null;
};

/** The picture for an activity row: a thread's first draft, else the request's own item. */
const thumbOf = (pic: Item | undefined) =>
  pic ? (pic.thumb ?? (pic.kind === "still" ? pic.media : null)) : null;

/** A plain https link, or null (no javascript: or data: schemes reach the app). */
const httpsLink = (url: string | null | undefined) =>
  url && /^https:\/\/[^\s"'<>`]+$/u.test(url) ? url : null;

/** The decision and thread a request's activity row links to. */
const linkedRows = (ctx: Ctx, row: Req) =>
  Promise.all([
    row.itemId ? decisionDoc(ctx, row.itemId) : null,
    row.kind === "thread" ? threadForRequest(ctx, row.id) : null,
  ]);

const activityEntry = async (ctx: Ctx, row: Req, items: Map<string, Item>) => {
  const item = row.itemId ? items.get(row.itemId) : undefined;
  const first = row.kind === "thread" ? items.get(String(firstItemOf(row) ?? "")) : undefined;
  const [decision, thread] = await linkedRows(ctx, row);
  const url = decision?.requestId === row.id ? decision.tweetUrl : thread?.url;
  const payload = record(row.payload);
  return {
    created: iso(row.createdAt),
    id: row.id,
    itemId: row.itemId ?? null,
    kind: row.kind,
    num: item?.num ?? null,
    payload: row.payload ?? {},
    result: row.result ?? null,
    runAt: iso(row.runAt),
    status: row.status,
    threadId: thread?.id ?? optionalText(payload.thread),
    thumb: mediaPath(thumbOf(first ?? item)),
    title: item?.title ?? null,
    updated: iso(row.updatedAt),
    url: httpsLink(url),
    when: row.scheduleMode ?? null,
  };
};

export const activity = async (ctx: Ctx) => {
  const recent = await ctx.db.query("requests").withIndex("byCreated").order("desc").take(120);
  const rows = recent.filter((row) => row.status !== "canceled").slice(0, 80);
  const firstIds = rows
    .filter((row) => row.kind === "thread")
    .map((row) => firstItemOf(row))
    .filter(isText);
  const items = await itemsById(ctx, [...rows.map((row) => row.itemId), ...firstIds]);
  return Promise.all(rows.map((row) => activityEntry(ctx, row, items)));
};

/** Drag to reorder in the Activity sheet: the waiting posts keep the same set of times, handed out in the new order. */
/** Give one waiting post its new slot, and its queued or scheduled decisions with it. */
const moveTo = async (ctx: MutationCtx, row: Req, runAt: number | undefined, now: number) => {
  await ctx.db.patch(row._id, { runAt, updatedAt: now });
  const decisions = await decisionsForRequest(ctx, row.id);
  const waiting = decisions.filter(
    (decision) => decision.status === "queued" || decision.status === "scheduled",
  );
  await Promise.all(
    waiting.map((decision) => ctx.db.patch(decision._id, { scheduleAt: runAt, updatedAt: now })),
  );
};

export const reorder = async (ctx: MutationCtx, raw: Json | undefined) => {
  const ids = Array.isArray(raw) ? [...new Set(raw.map(String))] : [];
  if (ids.length < 2 || ids.length > 90) {
    return fail("ids must list 2 to 90 waiting posts");
  }
  const now = Date.now();
  const found = await Promise.all(ids.map((id) => requestDoc(ctx, id)));
  const rows = found.filter(
    (row): row is Req =>
      row !== null && isPostKind(row.kind) && row.status === "queued" && (row.runAt ?? 0) > now,
  );
  if (rows.length !== ids.length) {
    return fail("The queue changed, try again", 409);
  }
  const times = rows.map((row) => row.runAt ?? now).toSorted((left, right) => left - right);
  const byId = new Map(rows.map((row) => [row.id, row]));
  await Promise.all(
    ids.map((id, index) => {
      const row = byId.get(id);
      return row ? moveTo(ctx, row, times[index], now) : null;
    }),
  );
  return { ok: true as const, order: ids.map((id, index) => ({ id, runAt: iso(times[index]) })) };
};

export const refUrls = (keys: Json | undefined, appUrl: string) =>
  (Array.isArray(keys) ? keys : []).map((key) => `${appUrl}${mediaPath(String(key))}`);

export const agentPending = async (ctx: Ctx, appUrl: string) => {
  const now = Date.now();
  const due = await ctx.db
    .query("requests")
    .withIndex("byStatus", (q) => q.eq("status", "queued").lte("runAt", now))
    .collect();
  const rows = due
    .filter((row) => row.kind === "edit" || row.kind === "batch")
    .toSorted(
      (left, right) => (left.runAt ?? 0) - (right.runAt ?? 0) || left.createdAt - right.createdAt,
    )
    .slice(0, 20);
  const items = await itemsById(
    ctx,
    rows.map((row) => row.itemId),
  );
  return {
    requests: rows.map((row) => {
      const item = row.itemId ? items.get(row.itemId) : undefined;
      return {
        attempts: row.attempts,
        claimedAt: iso(row.claimedAt),
        createdAt: iso(row.createdAt),
        id: row.id,
        images: refUrls(row.payload?.images, appUrl),
        itemId: row.itemId ?? null,
        kind: row.kind,
        media: item?.media ?? null,
        num: item?.num ?? null,
        payload: row.payload ?? {},
        result: row.result ?? null,
        runAt: iso(row.runAt),
        status: row.status,
        title: item?.title ?? null,
        updatedAt: iso(row.updatedAt),
      };
    }),
  };
};

export const agentClaim = async (ctx: MutationCtx, id: string) => {
  const row = await requestDoc(ctx, id);
  if (!row || row.status !== "queued" || !(row.kind === "edit" || row.kind === "batch")) {
    return { ok: false };
  }
  const now = Date.now();
  await ctx.db.patch(row._id, { claimedAt: now, status: "claimed", updatedAt: now });
  return { ok: true };
};

const AGENT_STATUSES = new Set(["claimed", "sent", "working", "done", "failed", "queued"]);

export const agentStatus = async (
  ctx: MutationCtx,
  body: { id?: unknown; result?: unknown; status?: unknown },
) => {
  const row = await requestDoc(ctx, String(body.id ?? ""));
  if (!row) {
    return fail("unknown request", 404);
  }
  if (isPostKind(row.kind)) {
    return fail("posts and threads are published by the server; nothing to report", 409);
  }
  const status = String(body.status ?? "");
  if (!AGENT_STATUSES.has(status)) {
    return fail("bad status");
  }
  // your Cancel wins over a late report
  if (row.status === "canceled") {
    return { ignored: true, ok: true as const };
  }
  const result =
    body.result === null || body.result === undefined ? null : String(body.result).slice(0, 2000);
  await ctx.db.patch(row._id, {
    attempts: row.attempts + (status === "failed" ? 1 : 0),
    result: result ?? row.result ?? null,
    status,
    updatedAt: Date.now(),
  });
  // Done means the revision is ready: put the card back in the swipe queue right away, even if the agent never
  // re-published a new version.
  if (status === "done" && row.kind === "edit" && row.itemId) {
    await landRevision(ctx, row.itemId, result ?? "marked done by your agent");
  }
  return { ok: true as const };
};

export const requestStatus = async (ctx: Ctx, id: string) => {
  const row = await requestDoc(ctx, id);
  if (!row) {
    return fail("unknown request", 404);
  }
  return {
    id: row.id,
    kind: row.kind,
    result: row.result ?? null,
    runAt: iso(row.runAt),
    status: row.status,
    xTweetId: row.xTweetId ?? null,
  };
};

/** Posted ledger in the shape analytics/lib/from_feed.py reads: {caption hash: {request, num, url, outcome, at}}. */
interface LedgerEntry {
  at: string | null;
  num: number | null;
  outcome: "posted" | "unknown";
  part: number;
  request: string;
  url: string | null;
}

export const ledger = async (ctx: Ctx) => {
  const out: Record<string, LedgerEntry> = {};
  const rows = await ctx.db.query("xPosts").withIndex("byCreated").collect();
  for (const row of rows) {
    if (!row.dry) {
      out[row.captionHash] = {
        at: iso(row.createdAt),
        num: row.num ?? null,
        outcome: row.status === "posted" ? "posted" : "unknown",
        part: row.partIndex,
        request: row.requestId,
        url: row.url ?? null,
      };
    }
  }
  return out;
};

/** The owner undid a decision the agent already heard about: tell it, so it can drop the earlier event. */
export const emitUndone = async (
  ctx: MutationCtx,
  itemId: string | null | undefined,
  requestId: string,
  appUrl: string,
) => {
  const item = itemId ? await itemDoc(ctx, itemId) : null;
  if (item) {
    await emit(ctx, "decision_undone", pieceOf(item), { requestId, status: "draft" }, appUrl);
  }
};
