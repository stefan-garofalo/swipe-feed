// Owner and agent calls on drafted threads.
import { v } from "convex/values";
import { cfgValidator, whenValidator } from "./lib/config";
import { serverMutation, serverQuery } from "./lib/server";
import { agentThread, agentThreadGet, agentThreadSplit, threadAction } from "./lib/threads";

export const act = serverMutation({
  args: { body: v.any(), cfg: cfgValidator, when: whenValidator },
  handler: (ctx, { body, cfg, when }) => threadAction(ctx, body ?? {}, cfg, when),
});

export const put = serverMutation({
  args: { body: v.any(), cfg: cfgValidator },
  handler: (ctx, { body, cfg }) => agentThread(ctx, body ?? {}, cfg),
});

export const split = serverMutation({
  args: { id: v.string() },
  handler: (ctx, { id }) => agentThreadSplit(ctx, id),
});

export const get = serverQuery({
  args: { id: v.string() },
  handler: (ctx, { id }) => agentThreadGet(ctx, id),
});
