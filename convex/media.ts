// The media index: every object in Vercel Blob that drafts point at. The bytes stay in Blob (direct multipart uploads
// from the agent CLI, private store served through /api/media); Convex records which keys exist.
import { v } from "convex/values";
import { serverMutation, serverQuery } from "./lib/server";

export const commit = serverMutation({
  args: {
    contentType: v.string(),
    key: v.string(),
    size: v.union(v.null(), v.number()),
    url: v.string(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("media")
      .withIndex("byKey", (q) => q.eq("key", args.key))
      .unique();
    const fields = { ...args, createdAt: Date.now() };
    await (row ? ctx.db.replace(row._id, fields) : ctx.db.insert("media", fields));
  },
});

export const keys = serverQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("media").collect();
    return rows.map((row) => row.key);
  },
});
