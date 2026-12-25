// What the hot-hours scheduler needs from the database: which start times are taken, the last post that went out, and
// the spacing set in the Activity sheet. The slot arithmetic itself is the pure convex/lib/schedule/slots.ts.
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { cfgValidator } from "./lib/config";
import { asResult, asServer, runMutation, runQuery } from "./lib/effect/run";
import { saveSpacing } from "./lib/schedule/spacing";
import { scheduleState } from "./lib/schedule/when";

export { SPACING_KEY } from "./lib/schedule/when";

export const state = query({
  args: { excludeId: v.optional(v.string()), secret: v.string() },
  handler: (ctx, { excludeId, secret }) =>
    runQuery(ctx, asServer(secret, scheduleState(excludeId === undefined ? [] : [excludeId]))),
});

/** Saves the gap between posts and re-packs the waiting queue with it (server twin of `owner.setSpacing`). */
export const setSpacing = mutation({
  args: { cfg: cfgValidator, secret: v.string(), spacingMin: v.number() },
  handler: (ctx, { cfg, secret, spacingMin }) =>
    runMutation(ctx, asServer(secret, asResult(saveSpacing(spacingMin, cfg)))),
});
