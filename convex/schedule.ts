// What the hot-hours scheduler needs from the database: which start times are taken, the last post that went out, and
// the spacing set in the Activity sheet. The slot arithmetic itself is the pure convex/lib/schedule/slots.ts.
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { kvSet } from "./lib/db";
import { asServer, runMutation, runQuery } from "./lib/effect/run";
import { scheduleState, SPACING_KEY } from "./lib/schedule/when";

export { SPACING_KEY } from "./lib/schedule/when";

export const state = query({
  args: { excludeId: v.optional(v.string()), secret: v.string() },
  handler: (ctx, { excludeId, secret }) =>
    runQuery(ctx, asServer(secret, scheduleState(excludeId))),
});

export const setSpacing = mutation({
  args: { secret: v.string(), spacingMin: v.number() },
  handler: (ctx, { secret, spacingMin }) =>
    runMutation(ctx, asServer(secret, kvSet(SPACING_KEY, spacingMin))),
});
