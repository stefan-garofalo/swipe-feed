// Agent REST and MCP item tools: list, read, patch and delete drafts, and the posting queue.
import { v } from "convex/values";
import { deleteItem, getItem, listItems, patchItem, queue as queueOf } from "./lib/agent";
import { cfgValidator } from "./lib/config";
import { serverMutation, serverQuery } from "./lib/server";

export const list = serverQuery({
  args: {
    batch: v.optional(v.string()),
    limit: v.optional(v.string()),
    offset: v.optional(v.string()),
    status: v.optional(v.string()),
    timeZone: v.string(),
  },
  handler: (ctx, { timeZone, ...args }) => listItems(ctx, args, timeZone),
});

export const get = serverQuery({
  args: { id: v.string(), timeZone: v.string() },
  handler: (ctx, { id, timeZone }) => getItem(ctx, id, timeZone),
});

export const patch = serverMutation({
  args: { body: v.any(), cfg: cfgValidator, id: v.string() },
  handler: (ctx, { body, cfg, id }) => patchItem(ctx, id, body ?? {}, cfg),
});

export const remove = serverMutation({
  args: { id: v.string() },
  handler: (ctx, { id }) => deleteItem(ctx, id),
});

export const queue = serverQuery({
  args: { timeZone: v.string() },
  handler: (ctx, { timeZone }) => queueOf(ctx, timeZone),
});
