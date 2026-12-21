// What the hot-hours scheduler needs from the database: which start times are taken, the last post that went out, and
// the spacing set in the Activity sheet. The slot arithmetic itself stays in src/lib/schedule (pure functions).
import { v } from "convex/values";
import { isNumber } from "../src/lib/json";
import { kvGet, kvSet } from "./lib/db";
import { serverMutation, serverQuery } from "./lib/server";

export const SPACING_KEY = "post_spacing_min";
const OPEN = ["queued", "claimed", "posting"];
const RECENT_MS = 3 * 86_400_000;

const isPost = (kind: string) => kind === "post" || kind === "thread";

export const state = serverQuery({
  args: { excludeId: v.optional(v.string()) },
  handler: async (ctx, { excludeId }) => {
    const byStatus = await Promise.all(
      OPEN.map((status) =>
        ctx.db
          .query("requests")
          .withIndex("byStatus", (q) => q.eq("status", status))
          .collect(),
      ),
    );
    const occupied: number[] = [];
    for (const row of byStatus.flat()) {
      if (isPost(row.kind) && row.id !== excludeId && isNumber(row.runAt)) {
        occupied.push(row.runAt);
      }
    }
    const posted = await ctx.db
      .query("requests")
      .withIndex("byStatusPosted", (q) => q.eq("status", "posted"))
      .order("desc")
      .take(400);
    let lastPosted = 0;
    for (const row of posted) {
      if (isPost(row.kind) && row.id !== excludeId && isNumber(row.postedAt)) {
        lastPosted = Math.max(lastPosted, row.postedAt);
        if (row.postedAt >= Date.now() - RECENT_MS) {
          occupied.push(row.postedAt);
        }
      }
    }
    const spacing = await kvGet(ctx, SPACING_KEY);
    const stored = spacing?.v;
    return { lastPosted, occupied, spacingMin: isNumber(stored) ? stored : null };
  },
});

export const setSpacing = serverMutation({
  args: { spacingMin: v.number() },
  handler: async (ctx, { spacingMin }) => {
    await kvSet(ctx, SPACING_KEY, spacingMin);
  },
});
