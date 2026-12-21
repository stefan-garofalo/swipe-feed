// Web Push subscriptions for the owner (one row per browser/device endpoint). Sending runs on the Next.js server
// (web-push needs Node), which reads them from here.
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import { mutation, query } from "./_generated/server";
import { now } from "./lib/db";
import { asServer, runMutation, runQuery } from "./lib/effect/run";
import { read, write } from "./lib/effect/services";

interface Subscription {
  readonly auth: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly userAgent: string | null;
}

const byEndpoint = (endpoint: string) =>
  read((ctx) =>
    ctx.db
      .query("pushSubscriptions")
      .withIndex("byEndpoint", (q) => q.eq("endpoint", endpoint))
      .unique(),
  );

const subscribeDevice = Effect.fn("Push.subscribe")(function* (subscription: Subscription) {
  const at = yield* now;
  const row = yield* byEndpoint(subscription.endpoint);
  yield* row === null
    ? write((ctx) =>
        ctx.db.insert("pushSubscriptions", { ...subscription, createdAt: at, updatedAt: at }),
      )
    : write((ctx) =>
        ctx.db.patch(row._id, {
          auth: subscription.auth,
          p256dh: subscription.p256dh,
          updatedAt: at,
          userAgent: subscription.userAgent,
        }),
      );
});

const unsubscribeDevice = Effect.fn("Push.unsubscribe")(function* (endpoint: string) {
  const row = yield* byEndpoint(endpoint);
  if (row !== null) {
    yield* write((ctx) => ctx.db.delete(row._id));
  }
});

export const has = query({
  args: { endpoint: v.string(), secret: v.string() },
  handler: (ctx, { endpoint, secret }) =>
    runQuery(
      ctx,
      asServer(
        secret,
        Effect.map(byEndpoint(endpoint), (row) => row !== null),
      ),
    ),
});

export const list = query({
  args: { secret: v.string() },
  handler: (ctx, { secret }) =>
    runQuery(
      ctx,
      asServer(
        secret,
        read((reader) => reader.db.query("pushSubscriptions").collect()),
      ),
    ),
});

export const subscribe = mutation({
  args: {
    auth: v.string(),
    endpoint: v.string(),
    p256dh: v.string(),
    secret: v.string(),
    userAgent: v.union(v.null(), v.string()),
  },
  handler: (ctx, { secret, ...subscription }) =>
    runMutation(ctx, asServer(secret, subscribeDevice(subscription))),
});

export const unsubscribe = mutation({
  args: { endpoint: v.string(), secret: v.string() },
  handler: (ctx, { endpoint, secret }) =>
    runMutation(ctx, asServer(secret, unsubscribeDevice(endpoint))),
});
