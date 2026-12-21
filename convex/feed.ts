// Owner and agent calls on the feed, through the Next.js routes (owner cookie or agent bearer token checked there).
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import { mutation, query } from "./_generated/server";
import { cfgValidator } from "./lib/config";
import { asResult, asServer, runMutation, runQuery } from "./lib/effect/run";
import {
  cardDetail,
  DecideBody,
  decide as decideItem,
  DeferBody,
  defer as deferItem,
  feedCards,
  heartbeat as beat,
  pulse as pulseOf,
  restore as restoreItem,
  skipped as skippedPage,
  statusInfo,
  upsertItems,
} from "./lib/feed";
import { decodeLoose, jsonOf } from "./lib/json";

const decodeDefer = decodeLoose(DeferBody);
const decodeDecide = decodeLoose(DecideBody);

export const cards = query({
  args: { secret: v.string() },
  handler: (ctx, { secret }) => runQuery(ctx, asServer(secret, feedCards)),
});

export const status = query({
  args: { secret: v.string() },
  handler: (ctx, { secret }) => runQuery(ctx, asServer(secret, statusInfo)),
});

export const pulse = query({
  args: { secret: v.string() },
  handler: (ctx, { secret }) => runQuery(ctx, asServer(secret, pulseOf)),
});

export const defer = mutation({
  args: { body: v.any(), secret: v.string() },
  handler: (ctx, { body, secret }) =>
    runMutation(ctx, asServer(secret, asResult(Effect.flatMap(decodeDefer(body), deferItem)))),
});

export const skipped = query({
  args: { offset: v.number(), secret: v.string() },
  handler: (ctx, { offset, secret }) => runQuery(ctx, asServer(secret, skippedPage(offset))),
});

export const restore = mutation({
  args: { id: v.string(), secret: v.string() },
  handler: (ctx, { id, secret }) => runMutation(ctx, asServer(secret, asResult(restoreItem(id)))),
});

export const decide = mutation({
  args: { body: v.any(), cfg: cfgValidator, secret: v.string() },
  handler: (ctx, { body, cfg, secret }) =>
    runMutation(
      ctx,
      asServer(
        secret,
        asResult(Effect.flatMap(decodeDecide(body), (fields) => decideItem(fields, cfg))),
      ),
    ),
});

export const upsert = mutation({
  args: { items: v.any(), secret: v.string() },
  handler: (ctx, { items, secret }) =>
    runMutation(ctx, asServer(secret, asResult(upsertItems(jsonOf(items))))),
});

export const heartbeat = mutation({
  args: { info: v.any(), secret: v.string() },
  handler: (ctx, { info, secret }) => runMutation(ctx, asServer(secret, beat(jsonOf(info)))),
});

export const detail = query({
  args: {
    itemId: v.optional(v.string()),
    requestId: v.optional(v.string()),
    secret: v.string(),
    threadId: v.optional(v.string()),
  },
  handler: (ctx, { secret, ...target }) => runQuery(ctx, asServer(secret, cardDetail(target))),
});
