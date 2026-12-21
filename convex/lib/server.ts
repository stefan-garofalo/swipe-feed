// Public functions the Next.js server calls. Each takes `secret` (CONVEX_SERVER_SECRET) and checks it before anything
// else, so the deployment URL being public exposes nothing.
import { v } from "convex/values";
import type { ObjectType, PropertyValidators } from "convex/values";
import { mutation, query } from "../_generated/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { assertServer } from "./auth";

interface Def<Ctx, Args extends PropertyValidators, Result> {
  args: Args;
  handler: (ctx: Ctx, args: ObjectType<Args>) => Promise<Result>;
}

export const serverQuery = <Args extends PropertyValidators, Result>(
  def: Def<QueryCtx, Args, Result>,
) =>
  query({
    args: { ...def.args, secret: v.string() },
    handler: async (ctx, { secret, ...rest }) => {
      await assertServer(secret);
      // SAFETY: `rest` is exactly the validated args minus `secret`, which is what `def.args` describes.
      return def.handler(ctx, rest as ObjectType<Args>);
    },
  });

export const serverMutation = <Args extends PropertyValidators, Result>(
  def: Def<MutationCtx, Args, Result>,
) =>
  mutation({
    args: { ...def.args, secret: v.string() },
    handler: async (ctx, { secret, ...rest }) => {
      await assertServer(secret);
      // SAFETY: `rest` is exactly the validated args minus `secret`, which is what `def.args` describes.
      return def.handler(ctx, rest as ObjectType<Args>);
    },
  });
