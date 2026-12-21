// Agent REST and MCP item tools: list, read, patch and delete drafts, and the posting queue.
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import { mutation, query } from "./_generated/server";
import {
  deleteItem,
  getItem,
  listItems,
  patchItem,
  PatchBody,
  queue as queueOf,
} from "./lib/agent";
import { cfgValidator } from "./lib/config";
import { asResult, asServer, runMutation, runQuery } from "./lib/effect/run";
import { decodeLoose } from "./lib/json";

const decodePatch = decodeLoose(PatchBody);

export const list = query({
  args: {
    batch: v.optional(v.string()),
    limit: v.optional(v.string()),
    offset: v.optional(v.string()),
    secret: v.string(),
    status: v.optional(v.string()),
    timeZone: v.string(),
  },
  handler: (ctx, { secret, timeZone, ...args }) =>
    runQuery(ctx, asServer(secret, listItems(args, timeZone))),
});

export const get = query({
  args: { id: v.string(), secret: v.string(), timeZone: v.string() },
  handler: (ctx, { id, secret, timeZone }) =>
    runQuery(ctx, asServer(secret, asResult(getItem(id, timeZone)))),
});

export const patch = mutation({
  args: { body: v.any(), cfg: cfgValidator, id: v.string(), secret: v.string() },
  handler: (ctx, { body, cfg, id, secret }) =>
    runMutation(
      ctx,
      asServer(
        secret,
        asResult(Effect.flatMap(decodePatch(body), (fields) => patchItem(id, fields, cfg))),
      ),
    ),
});

export const remove = mutation({
  args: { id: v.string(), secret: v.string() },
  handler: (ctx, { id, secret }) => runMutation(ctx, asServer(secret, asResult(deleteItem(id)))),
});

export const queue = query({
  args: { secret: v.string(), timeZone: v.string() },
  handler: (ctx, { secret, timeZone }) => runQuery(ctx, asServer(secret, queueOf(timeZone))),
});
