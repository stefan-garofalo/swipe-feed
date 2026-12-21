// Rejection reasons: the owner adds them from the phone, the agent lists `open` ones and settles them.
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import { mutation, query } from "./_generated/server";
import { cfgValidator } from "./lib/config";
import { asResult, asServer, runMutation, runQuery } from "./lib/effect/run";
import { decodeLoose } from "./lib/json";
import {
  listRejections,
  SaveBody,
  saveAndAnnounce,
  SettleBody,
  settleRejections,
} from "./lib/rejections";

const decodeSave = decodeLoose(SaveBody);
const decodeSettle = decodeLoose(SettleBody);

export const save = mutation({
  args: { body: v.any(), cfg: cfgValidator, secret: v.string() },
  handler: (ctx, { body, cfg, secret }) =>
    runMutation(
      ctx,
      asServer(
        secret,
        asResult(Effect.flatMap(decodeSave(body), (fields) => saveAndAnnounce(fields, cfg))),
      ),
    ),
});

export const list = query({
  args: {
    limit: v.optional(v.string()),
    offset: v.optional(v.string()),
    secret: v.string(),
    status: v.optional(v.string()),
  },
  handler: (ctx, { secret, ...args }) =>
    runQuery(ctx, asServer(secret, asResult(listRejections(args)))),
});

export const settle = mutation({
  args: { body: v.any(), secret: v.string() },
  handler: (ctx, { body, secret }) =>
    runMutation(
      ctx,
      asServer(secret, asResult(Effect.flatMap(decodeSettle(body), settleRejections))),
    ),
});
