// Rejection reasons: the owner adds them from the phone, the agent lists `open` ones and settles them.
import { v } from "convex/values";
import { cfgValidator } from "./lib/config";
import { emit, pieceOf } from "./lib/events";
import { listRejections, saveRejection, settleRejections } from "./lib/rejections";
import { serverMutation, serverQuery } from "./lib/server";

export const save = serverMutation({
  args: { body: v.any(), cfg: cfgValidator },
  handler: async (ctx, { body, cfg }) => {
    const result = await saveRejection(ctx, body ?? {});
    if ("error" in result) {
      return result;
    }
    // The skip itself was already announced; this tells the agent the reason that came with it.
    await emit(
      ctx,
      "piece_rejected",
      pieceOf(result.item),
      { reason: result.rejection?.reason, status: "open" },
      cfg.appUrl,
    );
    return { ok: true as const, rejection: result.rejection };
  },
});

export const list = serverQuery({
  args: {
    limit: v.optional(v.string()),
    offset: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  handler: (ctx, args) => listRejections(ctx, args),
});

export const settle = serverMutation({
  args: { body: v.any() },
  handler: (ctx, { body }) => settleRejections(ctx, body ?? {}),
});
