// Requests: posts and threads waiting for the publisher, and edit/batch requests waiting for the agent.
import * as Effect from "effect/Effect";
import type { Cfg } from "./config";
import {
  decisionDoc,
  decisionsForRequest,
  deleteDecision,
  filled,
  iso,
  itemDoc,
  itemsById,
  mediaPath,
  newId,
  now,
  patchDecisionsForRequest,
  patchThreadsForRequest,
  refKeys,
  requestDoc,
  requestsByStatus,
  requestsForItem,
  threadForRequest,
} from "./db";
import type { Item, Req } from "./db";
import { read, write } from "./effect/services";
import { refuse } from "./errors";
import { emit, pieceOf } from "./events";
import {
  fieldOf,
  isJsonList,
  jsonOf,
  Loose,
  LooseStruct,
  optionalTextOf,
  recordOf,
  stringOf,
  stringOrNull,
  Text,
  textOf,
} from "./json";
import type { Json, JsonObject } from "./json";
import { pendingCardOf } from "./changeplan";
import { pickedTime } from "./schedule/when";
import type { WhenMode } from "./schedule/when";
import { quoteUrl } from "./text";

export const IN_FLIGHT: readonly string[] = ["queued", "claimed", "posting"];
export const OPEN_AGENT: readonly string[] = ["queued", "sent", "claimed", "working"];
/** Queue visibility includes owner hand-offs (not publishable; never auto-retried). */
export const QUEUE_STATUSES: readonly string[] = [...IN_FLIGHT, "awaiting_owner"];
export const isPostKind = (kind: string) => kind === "post" || kind === "thread";

/** A request's stored payload as a JSON object (`{}` when it is missing or not an object). */
export const payloadOf = (request: Pick<Req, "payload"> | null | undefined) =>
  recordOf(jsonOf(request?.payload));

/** Hex SHA-256 prefix matching the publisher ledger (`captionHash` in run.ts). */
const captionHashOf = (caption: string) =>
  Effect.map(
    Effect.promise(async () => {
      const bytes = new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(
            caption.replaceAll(/\s+/gu, " ").trim().slice(0, 200).toLowerCase(),
          ),
        ),
      );
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 24);
    }),
    (hash) => hash,
  );

/** True when the request payload still carries a quote link. */
const hasQuote = (request: Req) => filled(stringOrNull(payloadOf(request).quoteUrl));

interface NewRequest {
  readonly idempotencyKey?: string | null;
  readonly itemId: string | null;
  readonly kind: string;
  readonly payload: JsonObject;
  readonly runAt?: number | null;
  readonly scheduleMode?: WhenMode | null;
}

export const newRequest = Effect.fn("Requests.create")(function* (request: NewRequest) {
  const id = yield* newId;
  const at = yield* now;
  yield* write((ctx) =>
    ctx.db.insert("requests", {
      attempts: 0,
      createdAt: at,
      id,
      idempotencyKey: request.idempotencyKey ?? null,
      itemId: request.itemId,
      kind: request.kind,
      payload: request.payload,
      runAt: request.runAt ?? at,
      scheduleMode: request.scheduleMode ?? null,
      status: "queued",
      updatedAt: at,
    }),
  );
  return id;
});

const xPostsFor = (requestId: string) =>
  read((ctx) =>
    ctx.db
      .query("xPosts")
      .withIndex("byRequestPart", (q) => q.eq("requestId", requestId))
      .collect(),
  );

export interface Canceled {
  readonly of?: number;
  readonly ok: true;
  readonly stopped?: boolean;
  readonly up?: number;
}

const stopThread = Effect.fn("Requests.stopThread")(function* (
  request: Req,
  up: number,
  of: number,
) {
  const message = `Stopped by you: ${up} of ${of} posts are up. Retry finishes the rest.`;
  const at = yield* now;
  yield* write((ctx) =>
    ctx.db.patch(request._id, {
      lockToken: null,
      result: message,
      status: "failed",
      updatedAt: at,
    }),
  );
  yield* patchDecisionsForRequest(request.id, { error: message, status: "failed" }, ["posted"]);
  yield* patchThreadsForRequest(request.id, { status: "failed" });
  return { of, ok: true, stopped: true, up } satisfies Canceled;
});

/**
 * What stops a plain cancel of a post or thread already partly handed to X: a refusal, or (a thread with parts up
 * while still running) the thread stopped where it is. Null when nothing does.
 */
const partlyPosted = Effect.fn("Requests.partlyPosted")(function* (
  request: Req,
  inFlight: boolean,
) {
  if (isPostKind(request.kind)) {
    const posts = yield* xPostsFor(request.id);
    if (posts.some((row) => row.status === "pending")) {
      return yield* refuse("it is being sent to X right now, too late to undo", 409);
    }
    if (request.kind === "post" && posts.some((row) => row.status === "posted")) {
      return yield* refuse("already posted", 409);
    }
  }
  if (request.kind !== "thread") {
    return null;
  }
  const thread = yield* threadForRequest(request.id);
  const parts = thread?.parts ?? [];
  const up = parts.filter((part) => filled(part.tweetId) || filled(part.url)).length;
  if (up === 0) {
    return null;
  }
  if (!inFlight) {
    return yield* refuse("part of this thread is already on X, use Retry to finish it", 409);
  }
  return yield* stopThread(request, up, parts.length);
});

/**
 * Undo works until the post is handed to X: queued, claimed, or uploading media. Once the publisher has written its
 * ledger row for the API call, it is too late. Mutations are serializable, so this cannot race the publisher's commit.
 * A thread with parts already up stops instead.
 */
export const cancelRequest = Effect.fn("Requests.cancel")(function* (id: string) {
  const request = yield* requestDoc(id);
  if (request === null) {
    return yield* refuse("unknown request", 404);
  }
  const isPost = isPostKind(request.kind);
  const inFlight = IN_FLIGHT.includes(request.status);
  const cancellable = isPost
    ? inFlight || request.status === "failed" || request.status === "awaiting_owner"
    : request.status === "queued";
  if (!cancellable) {
    return yield* refuse(request.status === "posted" ? "already posted" : "already started", 409);
  }
  const blocked = yield* partlyPosted(request, inFlight);
  if (blocked !== null) {
    return blocked;
  }
  const at = yield* now;
  yield* write((ctx) =>
    ctx.db.patch(request._id, { lockToken: null, status: "canceled", updatedAt: at }),
  );
  const { itemId } = request;
  if (request.kind === "post" && filled(itemId)) {
    // keep the text you wrote
    const caption = textOf(payloadOf(request).caption);
    const item = yield* itemDoc(itemId);
    if (caption !== "" && item !== null) {
      yield* write((ctx) => ctx.db.patch(item._id, { caption }));
    }
  }
  const decisions = yield* decisionsForRequest(request.id);
  yield* Effect.forEach(decisions, deleteDecision, { discard: true });
  if (request.kind === "thread") {
    yield* patchThreadsForRequest(request.id, { requestId: null, status: "draft" });
  }
  return { ok: true } satisfies Canceled;
});

export const reschedule = Effect.fn("Requests.reschedule")(function* (
  request: Req,
  value: Json | undefined,
) {
  const at = yield* pickedTime(value);
  if (request.status !== "queued") {
    return yield* refuse("already started", 409);
  }
  const updatedAt = yield* now;
  yield* write((ctx) => ctx.db.patch(request._id, { runAt: at, scheduleMode: "at", updatedAt }));
  yield* patchDecisionsForRequest(request.id, { scheduleAt: at, status: "scheduled" });
  return {
    ok: true as const,
    requestId: request.id,
    runAt: iso(at),
    when: "at" as const,
  };
});

/** Move a failed (or already waiting) quote post into awaiting_owner without calling X. */
const handOffFailed = Effect.fn("Requests.handOffFailed")(function* (request: Req) {
  if (request.kind !== "post" || !hasQuote(request)) {
    return yield* refuse("only quote posts can be handed off", 409);
  }
  if (request.status !== "failed" && request.status !== "awaiting_owner") {
    return yield* refuse("only failed or waiting quote posts can be handed off", 409);
  }
  const at = yield* now;
  const result = "Waiting for you to post the quote in X";
  yield* write((ctx) =>
    ctx.db.patch(request._id, {
      lockToken: null,
      result,
      status: "awaiting_owner",
      updatedAt: at,
    }),
  );
  yield* patchDecisionsForRequest(request.id, { error: null, status: "awaiting_owner" }, [
    "posted",
  ]);
  const item = filled(request.itemId) ? yield* itemDoc(request.itemId) : null;
  if (item !== null) {
    // emit needs appUrl — callers that need the webhook pass through requestAction with cfg
  }
  return { handedOff: true as const, ok: true as const };
});

export const retryRequest = Effect.fn("Requests.retry")(function* (request: Req) {
  if (request.status !== "failed") {
    return yield* refuse("only failed requests can be retried", 409);
  }
  // A failed quote post must not go back through the X API: hand it to the owner instead.
  if (request.kind === "post" && hasQuote(request)) {
    return yield* handOffFailed(request);
  }
  const at = yield* now;
  yield* write((ctx) =>
    ctx.db.patch(request._id, {
      lockToken: null,
      result: null,
      runAt: at,
      status: "queued",
      updatedAt: at,
    }),
  );
  // Retry is you saying you checked X: parts whose outcome was unknown may be sent again. Parts known to be up never are.
  const posts = yield* xPostsFor(request.id);
  yield* Effect.forEach(
    posts.filter((row) => row.status === "unknown"),
    (row) => write((ctx) => ctx.db.delete(row._id)),
    { discard: true },
  );
  if (isPostKind(request.kind)) {
    yield* patchDecisionsForRequest(request.id, { error: null, status: "queued" }, ["posted"]);
  }
  if (request.kind === "thread") {
    yield* patchThreadsForRequest(request.id, { status: "queued" });
  }
  return { ok: true as const };
});

/** Validate mark-posted inputs; answers the canonical X link or null (awaiting_owner, no paste). */
const postedLinkOf = Effect.fn("Requests.postedLinkOf")(function* (
  request: Req,
  tweetUrlRaw: Json | undefined,
) {
  if (request.kind !== "post") {
    return yield* refuse("only posts can be marked posted", 409);
  }
  if (request.status !== "awaiting_owner" && request.status !== "failed") {
    return yield* refuse("only waiting or failed posts can be marked posted", 409);
  }
  if (request.status === "failed" && !hasQuote(request)) {
    return yield* refuse("only failed quote posts can be marked posted", 409);
  }
  const raw = textOf(tweetUrlRaw ?? "").trim();
  if (request.status === "failed" && raw === "") {
    return yield* refuse("paste the X link to mark a failed post as posted", 400);
  }
  if (raw === "") {
    return null;
  }
  const link = quoteUrl(raw);
  if (link === null) {
    return yield* refuse("the X link must be a post link", 400);
  }
  return link;
});

/**
 * Owner (or agent) marked a quote as posted in X. Never calls the X API.
 * `awaiting_owner`: optional status URL. `failed` (quote 403): status URL required.
 * Records an xPosts ledger row so the same caption is not auto-posted later.
 * Does not emit `quote_ready` or send push — safe for already-posted failed rows (#29).
 */
export const markPosted = Effect.fn("Requests.markPosted")(function* (
  request: Req,
  tweetUrlRaw: Json | undefined,
  appUrl: string,
) {
  const link = yield* postedLinkOf(request, tweetUrlRaw);
  const tweetId = link?.match(/\/status\/(?<id>\d{1,20})/u)?.groups?.id ?? `owner-${request.id}`;
  const caption = textOf(payloadOf(request).caption).trim();
  const hash = yield* captionHashOf(caption === "" ? request.id : caption);
  const at = yield* now;
  const ledgerId = yield* newId;
  const existing = yield* xPostsFor(request.id);
  if (!existing.some((row) => row.partIndex === 0)) {
    yield* write((ctx) =>
      ctx.db.insert("xPosts", {
        captionHash: hash,
        createdAt: at,
        dry: false,
        error: null,
        id: ledgerId,
        num: null,
        partIndex: 0,
        requestId: request.id,
        status: "posted",
        tweetId,
        updatedAt: at,
        url: link,
      }),
    );
  }
  yield* write((ctx) =>
    ctx.db.patch(request._id, {
      lockToken: null,
      postedAt: at,
      result: "posted by you in X",
      status: "posted",
      updatedAt: at,
      xTweetId: tweetId,
    }),
  );
  yield* patchDecisionsForRequest(request.id, {
    error: null,
    status: "posted",
    tweetUrl: link,
    xTweetId: tweetId,
  });
  const item = filled(request.itemId) ? yield* itemDoc(request.itemId) : null;
  if (item !== null) {
    yield* emit(
      "piece_posted",
      pieceOf(item),
      { requestId: request.id, status: "posted", url: link },
      appUrl,
    );
  }
  return { ok: true as const, tweetUrl: link };
});

/**
 * Drop the quote and queue an ordinary auto post. The only path that may later send this request through the X API.
 */
const dropQuote = Effect.fn("Requests.dropQuote")(function* (request: Req) {
  if (request.status !== "awaiting_owner" || request.kind !== "post") {
    return yield* refuse("only waiting quote posts can drop the quote", 409);
  }
  const previous = payloadOf(request);
  const payload: JsonObject = Object.fromEntries(
    Object.entries(previous).filter(([key]) => key !== "quoteUrl"),
  );
  const at = yield* now;
  yield* write((ctx) =>
    ctx.db.patch(request._id, {
      lockToken: null,
      payload,
      result: null,
      runAt: at,
      status: "queued",
      updatedAt: at,
    }),
  );
  if (filled(request.itemId)) {
    const item = yield* itemDoc(request.itemId);
    if (item !== null) {
      yield* write((ctx) => ctx.db.patch(item._id, { quote: null, updatedAt: at }));
    }
  }
  yield* patchDecisionsForRequest(request.id, { error: null, status: "queued" }, ["posted"]);
  return { dropped: true as const, ok: true as const };
});

/** The owner undid a decision the agent already heard about: tell it, so it can drop the earlier event. */
export const emitUndone = Effect.fn("Requests.emitUndone")(function* (
  itemId: string | null | undefined,
  requestId: string,
  appUrl: string,
) {
  const item = filled(itemId) ? yield* itemDoc(itemId) : null;
  if (item !== null) {
    yield* emit("decision_undone", pieceOf(item), { requestId, status: "draft" }, appUrl);
  }
});

/** The Activity sheet's actions on one request: cancel, retry, handoff, mark posted, drop quote, or reschedule. */
export const requestAction = Effect.fn("Requests.action")(function* (
  name: string,
  id: string,
  scheduleAt: Json | undefined,
  cfg: Cfg,
) {
  if (name === "cancel") {
    const before = yield* requestDoc(id);
    const result = yield* cancelRequest(id);
    if (before !== null && isPostKind(before.kind) && !("stopped" in result)) {
      yield* emitUndone(before.itemId, id, cfg.appUrl);
    }
    return result;
  }
  const row = yield* requestDoc(id);
  if (row === null) {
    return yield* refuse("unknown request", 404);
  }
  if (name === "retry") {
    const result = yield* retryRequest(row);
    if ("handedOff" in result && result.handedOff) {
      const item = filled(row.itemId) ? yield* itemDoc(row.itemId) : null;
      if (item !== null) {
        yield* emit(
          "quote_ready",
          pieceOf(item),
          { requestId: id, status: "awaiting_owner" },
          cfg.appUrl,
        );
      }
    }
    return result;
  }
  if (name === "handoff") {
    const result = yield* handOffFailed(row);
    const item = filled(row.itemId) ? yield* itemDoc(row.itemId) : null;
    if (item !== null) {
      yield* emit(
        "quote_ready",
        pieceOf(item),
        { requestId: id, status: "awaiting_owner" },
        cfg.appUrl,
      );
    }
    return result;
  }
  if (name === "mark_posted") {
    return yield* markPosted(row, scheduleAt, cfg.appUrl);
  }
  if (name === "drop_quote") {
    return yield* dropQuote(row);
  }
  if (name === "reschedule" && isPostKind(row.kind)) {
    return yield* reschedule(row, scheduleAt);
  }
  return yield* refuse("unknown action");
});

/**
 * A regenerated card is back: the agent republished it, or marked its edit request done. In one mutation the edit
 * decision goes, the card is tagged Updated and moves to the top of the swipe queue, and every open edit request for
 * it is closed. Answers false when the item has nothing waiting on a revision.
 * Pass `revision` when a change plan was enforced on publish (phone Updated summary).
 */
export interface RevisionFields {
  readonly changed: readonly string[];
  readonly changedAlts: readonly number[];
  readonly kept: readonly string[];
}

export const landRevision = Effect.fn("Requests.landRevision")(function* (
  itemId: string,
  result: string,
  revision?: RevisionFields | null,
) {
  const item = yield* itemDoc(itemId);
  if (item === null) {
    return false;
  }
  const decision = yield* decisionDoc(itemId);
  const requests = yield* requestsForItem(itemId);
  const open = requests.filter((row) => row.kind === "edit" && OPEN_AGENT.includes(row.status));
  if (decision?.status !== "edit" && open.length === 0) {
    return false;
  }
  const at = yield* now;
  yield* Effect.forEach(
    open,
    (row) =>
      write((ctx) =>
        ctx.db.patch(row._id, { result: row.result ?? result, status: "done", updatedAt: at }),
      ),
    { discard: true },
  );
  if (decision?.status === "edit") {
    yield* deleteDecision(decision);
  }
  if (revision === undefined) {
    yield* write((ctx) =>
      ctx.db.patch(item._id, {
        decided: false,
        deferredAt: null,
        edited: true,
        restoredAt: at,
        updatedAt: at,
      }),
    );
  } else if (revision === null) {
    yield* write((ctx) =>
      ctx.db.patch(item._id, {
        decided: false,
        deferredAt: null,
        edited: true,
        restoredAt: at,
        revision: null,
        updatedAt: at,
      }),
    );
  } else {
    yield* write((ctx) =>
      ctx.db.patch(item._id, {
        decided: false,
        deferredAt: null,
        edited: true,
        restoredAt: at,
        revision: {
          changed: [...revision.changed],
          changedAlts: [...revision.changedAlts],
          kept: [...revision.kept],
        },
        updatedAt: at,
      }),
    );
  }
  return true;
});

/** The first part of a thread request's payload that comes from a draft, by item id. */
const firstItemOf = (row: Req) => {
  const { parts } = payloadOf(row);
  const ids = (isJsonList(parts) ? parts : []).map((part) => fieldOf(part, "itemId"));
  return ids.map(stringOrNull).find(filled) ?? null;
};

/** The picture for an activity row: a thread's first draft, else the request's own item. */
const thumbOf = (pic: Item | undefined) =>
  pic === undefined ? null : (pic.thumb ?? (pic.kind === "still" ? pic.media : null));

const HTTPS_LINK = /^https:\/\/[^\s"'<>`]+$/u;

/** A plain https link, or null (no javascript: or data: schemes reach the app). */
const httpsLink = (url: string | null | undefined) =>
  filled(url) && HTTPS_LINK.test(url) ? url : null;

const activityEntry = Effect.fn("Requests.activityEntry")(function* (
  row: Req,
  items: Map<string, Item>,
) {
  const item = filled(row.itemId) ? items.get(row.itemId) : undefined;
  const first = row.kind === "thread" ? items.get(firstItemOf(row) ?? "") : undefined;
  const [decision, thread] = yield* Effect.all(
    [
      filled(row.itemId) ? decisionDoc(row.itemId) : Effect.succeed(null),
      row.kind === "thread" ? threadForRequest(row.id) : Effect.succeed(null),
    ],
    { concurrency: "unbounded" },
  );
  const url = decision?.requestId === row.id ? decision.tweetUrl : thread?.url;
  const payload = payloadOf(row);
  return {
    created: iso(row.createdAt),
    id: row.id,
    itemId: row.itemId ?? null,
    kind: row.kind,
    num: item?.num ?? null,
    payload,
    result: row.result ?? null,
    runAt: iso(row.runAt),
    status: row.status,
    threadId: thread?.id ?? optionalTextOf(payload.thread),
    thumb: mediaPath(thumbOf(first ?? item)),
    title: item?.title ?? null,
    updated: iso(row.updatedAt),
    url: httpsLink(url),
    when: row.scheduleMode ?? null,
  };
});

/** The Activity sheet: the newest 80 requests that were not canceled. */
export const activity = Effect.gen(function* () {
  const recent = yield* read((ctx) =>
    ctx.db.query("requests").withIndex("byCreated").order("desc").take(120),
  );
  const rows = recent.filter((row) => row.status !== "canceled").slice(0, 80);
  const firstIds = rows.filter((row) => row.kind === "thread").map(firstItemOf);
  const items = yield* itemsById([...rows.map((row) => row.itemId), ...firstIds]);
  return yield* Effect.forEach(rows, (row) => activityEntry(row, items), {
    concurrency: "unbounded",
  });
});

/** Give one waiting post its new slot, and its queued or scheduled decisions with it. */
export const moveTo = Effect.fn("Requests.moveTo")(function* (row: Req, runAt: number, at: number) {
  yield* write((ctx) => ctx.db.patch(row._id, { runAt, updatedAt: at }));
  const decisions = yield* decisionsForRequest(row.id);
  yield* Effect.forEach(
    decisions.filter((decision) => decision.status === "queued" || decision.status === "scheduled"),
    (decision) => write((ctx) => ctx.db.patch(decision._id, { scheduleAt: runAt, updatedAt: at })),
    { discard: true },
  );
});

/** Drag to reorder in the Activity sheet: the waiting posts keep the same set of times, handed out in the new order. */
export const reorder = Effect.fn("Requests.reorder")(function* (raw: Json | undefined) {
  const ids = isJsonList(raw) ? [...new Set(raw.map(stringOf))] : [];
  if (ids.length < 2 || ids.length > 90) {
    return yield* refuse("ids must list 2 to 90 waiting posts");
  }
  const at = yield* now;
  const found = yield* Effect.forEach(ids, requestDoc, { concurrency: "unbounded" });
  const rows = found.filter(
    (row): row is Req =>
      row !== null && isPostKind(row.kind) && row.status === "queued" && (row.runAt ?? 0) > at,
  );
  if (rows.length !== ids.length) {
    return yield* refuse("The queue changed, try again", 409);
  }
  const times = rows.map((row) => row.runAt ?? at).toSorted((left, right) => left - right);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const order = ids.map((id, index) => ({ id, runAt: times[index] ?? at }));
  yield* Effect.forEach(
    order,
    ({ id, runAt }) => {
      const row = byId.get(id);
      return row === undefined ? Effect.void : moveTo(row, runAt, at);
    },
    { discard: true },
  );
  return { ok: true as const, order: order.map(({ id, runAt }) => ({ id, runAt: iso(runAt) })) };
});

/** What the owner asked for with "Make me N more drafts". */
export interface BatchAsk {
  readonly count: number;
  readonly images: Json | undefined;
  readonly text: string;
}

/** "Make me N more drafts": count clamped to 1..40 (10 when missing or 0), text trimmed to 4000 characters. */
export const newBatch = Effect.fn("Requests.batch")(function* (body: BatchAsk) {
  const asked = Number.isFinite(body.count) ? Math.trunc(body.count) : 0;
  const count = Math.max(1, Math.min(40, asked === 0 ? 10 : asked));
  const text = body.text.trim().slice(0, 4000);
  const refs = refKeys(body.images);
  const payload: JsonObject = refs.length > 0 ? { count, images: refs, text } : { count, text };
  const requestId = yield* newRequest({ itemId: null, kind: "batch", payload });
  return { ok: true as const, relay: true, requestId };
});

export const refUrls = (keys: Json | undefined, appUrl: string) =>
  (isJsonList(keys) ? keys : []).map((key) => `${appUrl}${mediaPath(stringOf(key)) ?? ""}`);

/** The agent's work list: queued edit and batch requests that are due, oldest first. */
export const agentPending = Effect.fn("Requests.agentPending")(function* (appUrl: string) {
  const at = yield* now;
  const due = yield* read((ctx) =>
    ctx.db
      .query("requests")
      .withIndex("byStatus", (q) => q.eq("status", "queued").lte("runAt", at))
      .collect(),
  );
  const rows = due
    .filter((row) => row.kind === "edit" || row.kind === "batch")
    .toSorted(
      (left, right) => (left.runAt ?? 0) - (right.runAt ?? 0) || left.createdAt - right.createdAt,
    )
    .slice(0, 20);
  const items = yield* itemsById(rows.map((row) => row.itemId));
  return {
    requests: rows.map((row) => {
      const item = filled(row.itemId) ? items.get(row.itemId) : undefined;
      const payload = payloadOf(row);
      const note = textOf(payload.text);
      return {
        attempts: row.attempts,
        // What the agent needs to write a change plan: note + numbered captions + other parts.
        card: pendingCardOf(item, note),
        claimedAt: iso(row.claimedAt),
        createdAt: iso(row.createdAt),
        id: row.id,
        images: refUrls(payload.images, appUrl),
        itemId: row.itemId ?? null,
        kind: row.kind,
        media: item?.media ?? null,
        num: item?.num ?? null,
        payload,
        planRequired: payload.planRequired === true,
        result: row.result ?? null,
        runAt: iso(row.runAt),
        status: row.status,
        title: item?.title ?? null,
        updatedAt: iso(row.updatedAt),
      };
    }),
  };
});

const isAgentWork = (row: Req | null): row is Req =>
  row?.status === "queued" && (row.kind === "edit" || row.kind === "batch");

export const agentClaim = Effect.fn("Requests.agentClaim")(function* (id: string) {
  const row = yield* requestDoc(id);
  if (!isAgentWork(row)) {
    return { ok: false };
  }
  const at = yield* now;
  yield* write((ctx) => ctx.db.patch(row._id, { claimedAt: at, status: "claimed", updatedAt: at }));
  return { ok: true };
});

const AGENT_STATUSES = new Set(["claimed", "sent", "working", "done", "failed", "queued"]);

/** POST /api/agent/status: `{ id, status, result? }`. */
export const ReportBody = LooseStruct({ id: Text(), result: Loose, status: Text() });

export const agentStatus = Effect.fn("Requests.agentStatus")(function* (
  body: typeof ReportBody.Type,
) {
  const row = yield* requestDoc(body.id);
  if (row === null) {
    return yield* refuse("unknown request", 404);
  }
  if (isPostKind(row.kind)) {
    return yield* refuse("posts and threads are published by the server; nothing to report", 409);
  }
  const { status } = body;
  if (!AGENT_STATUSES.has(status)) {
    return yield* refuse("bad status");
  }
  // your Cancel wins over a late report
  if (row.status === "canceled") {
    return { ignored: true, ok: true as const };
  }
  const result =
    body.result === null || body.result === undefined ? null : textOf(body.result).slice(0, 2000);
  const at = yield* now;
  yield* write((ctx) =>
    ctx.db.patch(row._id, {
      attempts: row.attempts + (status === "failed" ? 1 : 0),
      result: result ?? row.result ?? null,
      status,
      updatedAt: at,
    }),
  );
  // Done means the revision is ready: put the card back in the swipe queue right away, even if the agent never
  // re-published a new version.
  if (status === "done" && row.kind === "edit" && filled(row.itemId)) {
    yield* landRevision(row.itemId, result ?? "marked done by your agent");
  }
  return { ok: true as const };
});

export const requestStatus = Effect.fn("Requests.status")(function* (id: string) {
  const row = yield* requestDoc(id);
  if (row === null) {
    return yield* refuse("unknown request", 404);
  }
  return {
    id: row.id,
    kind: row.kind,
    result: row.result ?? null,
    runAt: iso(row.runAt),
    status: row.status,
    xTweetId: row.xTweetId ?? null,
  };
});

/** One posted (or maybe posted) caption in the ledger analytics/lib/from_feed.py reads. */
interface LedgerEntry {
  readonly at: string | null;
  readonly num: number | null;
  readonly outcome: "posted" | "unknown";
  readonly part: number;
  readonly request: string;
  readonly url: string | null;
}

/** Caption hash -> the last post with that caption. */
type Ledger = Record<string, LedgerEntry>;

/** Posted ledger in the shape analytics/lib/from_feed.py reads: {caption hash: {request, num, url, outcome, at}}. */
export const ledger = Effect.gen(function* () {
  const out: Ledger = {};
  const rows = yield* read((ctx) => ctx.db.query("xPosts").withIndex("byCreated").collect());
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
});

/** For the pipeline webhook relay (PIPELINE_WEBHOOK_URL): a queued edit or batch request with its piece. */
export const forRelay = Effect.fn("Requests.forRelay")(function* (id: string) {
  const row = yield* requestDoc(id);
  if (!isAgentWork(row)) {
    return null;
  }
  const item = filled(row.itemId) ? yield* itemDoc(row.itemId) : null;
  return {
    id: row.id,
    kind: row.kind,
    num: item?.num ?? null,
    payload: payloadOf(row),
    title: item?.title ?? null,
  };
});

export const relayed = Effect.fn("Requests.relayed")(function* (
  id: string,
  error: string | undefined,
) {
  const row = yield* requestDoc(id);
  if (row === null) {
    return;
  }
  const at = yield* now;
  if (filled(error)) {
    yield* write((ctx) =>
      ctx.db.patch(row._id, {
        result: `Webhook failed, retrying: ${error}`.slice(0, 300),
        updatedAt: at,
      }),
    );
  } else if (row.status === "queued") {
    yield* write((ctx) => ctx.db.patch(row._id, { status: "sent", updatedAt: at }));
  }
});

/** Cron: edit and batch requests the relay hasn't delivered yet (failed or never ran), oldest first. */
export const unrelayed = Effect.gen(function* () {
  const at = yield* now;
  const rows = yield* requestsByStatus("queued");
  return rows
    .filter((row) => (row.kind === "edit" || row.kind === "batch") && row.createdAt < at - 60_000)
    .slice(0, 10)
    .map((row) => row.id);
});
