// Owner actions on requests (Activity sheet) and the agent's side of edit and batch requests.
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import { mutation, query } from "./_generated/server";
import { cfgValidator } from "./lib/config";
import { asResult, asServer, runMutation, runQuery } from "./lib/effect/run";
import { decodeLoose, jsonOf } from "./lib/json";
import {
  activity as activityOf,
  agentClaim,
  agentPending,
  agentStatus,
  cancelRequest,
  forRelay as relayRequest,
  ledger as ledgerOf,
  newBatch,
  relayed as markRelayed,
  reorder as reorderPosts,
  ReportBody,
  requestAction,
  requestStatus,
  unrelayed as unrelayedIds,
} from "./lib/requests";

const decodeReport = decodeLoose(ReportBody);

export const action = mutation({
  args: {
    action: v.string(),
    cfg: cfgValidator,
    id: v.string(),
    scheduleAt: v.optional(v.any()),
    secret: v.string(),
  },
  handler: (ctx, { action: name, cfg, id, scheduleAt, secret }) =>
    runMutation(ctx, asServer(secret, asResult(requestAction(name, id, jsonOf(scheduleAt), cfg)))),
});

/** Agent cancel: same rules as the owner's Undo. */
export const cancel = mutation({
  args: { id: v.string(), secret: v.string() },
  handler: (ctx, { id, secret }) => runMutation(ctx, asServer(secret, asResult(cancelRequest(id)))),
});

export const activity = query({
  args: { secret: v.string() },
  handler: (ctx, { secret }) => runQuery(ctx, asServer(secret, activityOf)),
});

export const reorder = mutation({
  args: { ids: v.any(), secret: v.string() },
  handler: (ctx, { ids, secret }) =>
    runMutation(ctx, asServer(secret, asResult(reorderPosts(jsonOf(ids))))),
});

export const batch = mutation({
  args: { count: v.number(), images: v.any(), secret: v.string(), text: v.string() },
  handler: (ctx, { count, images, secret, text }) =>
    runMutation(ctx, asServer(secret, newBatch({ count, images: jsonOf(images), text }))),
});

export const pending = query({
  args: { appUrl: v.string(), secret: v.string() },
  handler: (ctx, { appUrl, secret }) => runQuery(ctx, asServer(secret, agentPending(appUrl))),
});

export const claim = mutation({
  args: { id: v.string(), secret: v.string() },
  handler: (ctx, { id, secret }) => runMutation(ctx, asServer(secret, agentClaim(id))),
});

export const report = mutation({
  args: { body: v.any(), secret: v.string() },
  handler: (ctx, { body, secret }) =>
    runMutation(ctx, asServer(secret, asResult(Effect.flatMap(decodeReport(body), agentStatus)))),
});

export const get = query({
  args: { id: v.string(), secret: v.string() },
  handler: (ctx, { id, secret }) => runQuery(ctx, asServer(secret, asResult(requestStatus(id)))),
});

export const ledger = query({
  args: { secret: v.string() },
  handler: (ctx, { secret }) => runQuery(ctx, asServer(secret, ledgerOf)),
});

/** For the pipeline webhook relay (PIPELINE_WEBHOOK_URL): a queued edit or batch request with its piece. */
export const forRelay = query({
  args: { id: v.string(), secret: v.string() },
  handler: (ctx, { id, secret }) => runQuery(ctx, asServer(secret, relayRequest(id))),
});

export const relayed = mutation({
  args: { error: v.optional(v.string()), id: v.string(), secret: v.string() },
  handler: (ctx, { error, id, secret }) =>
    runMutation(ctx, asServer(secret, markRelayed(id, error))),
});

/** Cron: edit and batch requests the relay hasn't delivered yet (failed or never ran), oldest first. */
export const unrelayed = query({
  args: { secret: v.string() },
  handler: (ctx, { secret }) => runQuery(ctx, asServer(secret, unrelayedIds)),
});
