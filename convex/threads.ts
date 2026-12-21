// Owner and agent calls on drafted threads.
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import { mutation, query } from "./_generated/server";
import { cfgValidator } from "./lib/config";
import { asResult, asServer, runMutation, runQuery } from "./lib/effect/run";
import { decodeLoose } from "./lib/json";
import {
  agentThread,
  agentThreadGet,
  agentThreadSplit,
  threadAction,
  ThreadBody,
} from "./lib/threads";

const decodeThread = decodeLoose(ThreadBody);

export const act = mutation({
  args: { body: v.any(), cfg: cfgValidator, secret: v.string() },
  handler: (ctx, { body, cfg, secret }) =>
    runMutation(
      ctx,
      asServer(
        secret,
        asResult(Effect.flatMap(decodeThread(body), (fields) => threadAction(fields, cfg))),
      ),
    ),
});

export const put = mutation({
  args: { body: v.any(), cfg: cfgValidator, secret: v.string() },
  handler: (ctx, { body, cfg, secret }) =>
    runMutation(
      ctx,
      asServer(
        secret,
        asResult(Effect.flatMap(decodeThread(body), (fields) => agentThread(fields, cfg))),
      ),
    ),
});

export const split = mutation({
  args: { id: v.string(), secret: v.string() },
  handler: (ctx, { id, secret }) =>
    runMutation(ctx, asServer(secret, asResult(agentThreadSplit(id)))),
});

export const get = query({
  args: { id: v.string(), secret: v.string() },
  handler: (ctx, { id, secret }) => runQuery(ctx, asServer(secret, asResult(agentThreadGet(id)))),
});
