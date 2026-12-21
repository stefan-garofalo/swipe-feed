// Web Push subscriptions for the owner (one row per browser/device endpoint). Sending runs on the Next.js server
// (web-push needs Node), which reads them from here.
import { v } from "convex/values";
import { serverMutation, serverQuery } from "./lib/server";

export const has = serverQuery({
  args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }) =>
    Boolean(
      await ctx.db
        .query("pushSubscriptions")
        .withIndex("byEndpoint", (q) => q.eq("endpoint", endpoint))
        .unique(),
    ),
});

export const list = serverQuery({
  args: {},
  handler: (ctx) => ctx.db.query("pushSubscriptions").collect(),
});

export const subscribe = serverMutation({
  args: {
    auth: v.string(),
    endpoint: v.string(),
    p256dh: v.string(),
    userAgent: v.union(v.null(), v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await ctx.db
      .query("pushSubscriptions")
      .withIndex("byEndpoint", (q) => q.eq("endpoint", args.endpoint))
      .unique();
    await (row
      ? ctx.db.patch(row._id, {
          auth: args.auth,
          p256dh: args.p256dh,
          updatedAt: now,
          userAgent: args.userAgent,
        })
      : ctx.db.insert("pushSubscriptions", { ...args, createdAt: now, updatedAt: now }));
  },
});

export const unsubscribe = serverMutation({
  args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }) => {
    const row = await ctx.db
      .query("pushSubscriptions")
      .withIndex("byEndpoint", (q) => q.eq("endpoint", endpoint))
      .unique();
    if (row) {
      await ctx.db.delete(row._id);
    }
  },
});
