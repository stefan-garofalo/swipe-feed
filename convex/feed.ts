// Owner and agent calls on the feed, through the Next.js routes (owner cookie or agent bearer token checked there).
import { v } from "convex/values";
import { isText, record } from "../src/lib/json";
import { cfgValidator, whenValidator } from "./lib/config";
import {
  decisionDoc,
  iso,
  itemDoc,
  itemOut,
  rejectionForItem,
  rejectionOut,
  requestDoc,
  threadDoc,
  threadOut,
} from "./lib/db";
import type { Ctx, Decision, Item, Req } from "./lib/db";
import {
  decide as decideItem,
  defer as deferItem,
  feedCards,
  heartbeat as beat,
  pulse as pulseOf,
  restore as restoreItem,
  skipped as skippedPage,
  statusInfo,
  upsertItems,
} from "./lib/feed";
import { serverMutation, serverQuery } from "./lib/server";

export const cards = serverQuery({ args: {}, handler: (ctx) => feedCards(ctx) });

export const status = serverQuery({ args: {}, handler: (ctx) => statusInfo(ctx) });

export const pulse = serverQuery({ args: {}, handler: (ctx) => pulseOf(ctx) });

export const defer = serverMutation({
  args: { body: v.any() },
  handler: (ctx, { body }) => deferItem(ctx, body ?? {}),
});

export const skipped = serverQuery({
  args: { offset: v.number() },
  handler: (ctx, { offset }) => skippedPage(ctx, offset),
});

export const restore = serverMutation({
  args: { id: v.string() },
  handler: (ctx, { id }) => restoreItem(ctx, id),
});

export const decide = serverMutation({
  args: { body: v.any(), cfg: cfgValidator, when: whenValidator },
  handler: (ctx, { body, cfg, when }) => decideItem(ctx, body ?? {}, cfg, when),
});

export const upsert = serverMutation({
  args: { items: v.any() },
  handler: (ctx, { items }) => upsertItems(ctx, items),
});

export const heartbeat = serverMutation({
  args: { info: v.any() },
  handler: (ctx, { info }) => beat(ctx, info),
});

/**
 * Everything about one card, for the details sheet the Activity list opens: the draft, its decision, the request
 * behind it, a rejection reason, and where it is now (in the swipe queue, out for regeneration, scheduled, posted...).
 */
/** The thread a request belongs to, from its payload (threads use `threadId`, thread edits `thread`). */
const threadIdOf = (request: Req | null) => {
  const payload = record(request?.payload);
  if (isText(payload.threadId)) {
    return payload.threadId;
  }
  return isText(payload.thread) ? payload.thread : null;
};

const requestCard = (request: Req) => ({
  created: iso(request.createdAt),
  id: request.id,
  kind: request.kind,
  payload: request.payload ?? {},
  result: request.result ?? null,
  runAt: iso(request.runAt),
  status: request.status,
  updated: iso(request.updatedAt),
  when: request.scheduleMode ?? null,
});

const decisionCard = (decision: Decision) => ({
  caption: decision.caption ?? null,
  error: decision.error ?? null,
  note: decision.note ?? null,
  requestId: decision.requestId ?? null,
  scheduleAt: iso(decision.scheduleAt),
  status: decision.status,
  tweetUrl: decision.tweetUrl ?? null,
});

/** Where a draft is now: in the swipe queue, skipped, or its decision's status (queued, scheduled, posted...). */
const whereOf = (decision: Decision | null) => {
  if (!decision) {
    return "queue";
  }
  return decision.status === "pass" && !decision.requestId ? "skipped" : decision.status;
};

const itemCard = async (ctx: Ctx, item: Item) => {
  const [decision, rejection] = await Promise.all([
    decisionDoc(ctx, item.id),
    rejectionForItem(ctx, item.id),
  ]);
  return {
    ...itemOut(item),
    decision: decision ? decisionCard(decision) : null,
    rejection: rejection ? rejectionOut(rejection) : null,
    where: whereOf(decision),
  };
};

export const cardDetail = async (
  ctx: Ctx,
  args: { itemId?: string | null; requestId?: string | null; threadId?: string | null },
) => {
  const request = args.requestId ? await requestDoc(ctx, args.requestId) : null;
  const itemId = args.itemId ?? request?.itemId ?? null;
  const threadId = args.threadId ?? threadIdOf(request);
  const requestOut = request ? requestCard(request) : null;
  if (itemId) {
    const item = await itemDoc(ctx, itemId);
    const card = item ? await itemCard(ctx, item) : null;
    return { item: card, request: requestOut, thread: null };
  }
  const thread = threadId ? await threadDoc(ctx, threadId) : null;
  const threadCard = thread ? await threadOut(ctx, thread) : null;
  return { item: null, request: requestOut, thread: threadCard };
};

export const detail = serverQuery({
  args: {
    itemId: v.optional(v.string()),
    requestId: v.optional(v.string()),
    threadId: v.optional(v.string()),
  },
  handler: (ctx, args) => cardDetail(ctx, args),
});
