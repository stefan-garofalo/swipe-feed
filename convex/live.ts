// Read-only live queries for the phone. The browser subscribes with a short-lived view token from /api/live/token
// (owner cookie required), and Convex pushes a new result whenever a card, decision, request or thread changes: a
// regeneration being picked up, a revised card landing, a post going out. The phone's own writes are convex/owner.ts.
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { query } from "./_generated/server";
import { iso, kvGet } from "./lib/db";
import { asViewer, runQuery } from "./lib/effect/run";
import { cardDetail, feedCards, statusInfo } from "./lib/feed";
import { isJsonObject, stringOrNull, textOf } from "./lib/json";
import type { Json } from "./lib/json";
import { activity as activityOf } from "./lib/requests";
import { TOKEN_KEY } from "./kv";

/** What the phone shows about the connected X account (the sealed tokens themselves never leave the server). */
const xAccountOf = (value: Json | undefined) => {
  const x = isJsonObject(value) ? value : undefined;
  const scopes = textOf(x?.scope)
    .split(/\s+/u)
    .filter((scope) => scope !== "");
  const expiresAt = x?.expiresAt;
  return {
    canRefresh: Predicate.isTruthy(x?.refresh),
    canUploadMedia: scopes.includes("media") || scopes.includes("media.write"),
    connected: x !== undefined && !Predicate.isTruthy(x.needsReconnect),
    expiresAt: Predicate.isNumber(expiresAt) ? iso(expiresAt) : null,
    needsReconnect: stringOrNull(x?.needsReconnect),
    scopes,
    username: stringOrNull(x?.username),
  };
};

const liveFeed = Effect.gen(function* () {
  const [items, status, stored] = yield* Effect.all([feedCards, statusInfo, kvGet(TOKEN_KEY)], {
    concurrency: "unbounded",
  });
  return { items, ...status, xAccount: xAccountOf(stored?.v) };
});

export const feed = query({
  args: { token: v.string() },
  handler: (ctx, { token }) => runQuery(ctx, asViewer(token, liveFeed)),
});

export const activity = query({
  args: { token: v.string() },
  handler: (ctx, { token }) => runQuery(ctx, asViewer(token, activityOf)),
});

export const detail = query({
  args: {
    itemId: v.optional(v.string()),
    requestId: v.optional(v.string()),
    threadId: v.optional(v.string()),
    token: v.string(),
  },
  handler: (ctx, { token, ...target }) => runQuery(ctx, asViewer(token, cardDetail(target))),
});
