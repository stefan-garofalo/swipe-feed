// Settings the Next.js server passes on each call that needs them. They come from the Vercel environment, so there is
// one source of truth for the caption limit and the public app URL; Convex only needs CONVEX_SERVER_SECRET and the
// agent webhook settings.
import { v } from "convex/values";
import type { Infer } from "convex/values";

export const cfgValidator = v.object({
  appUrl: v.string(),
  captionMax: v.number(),
  timeZone: v.string(),
});
export type Cfg = Infer<typeof cfgValidator>;

/** A schedule the server already resolved (Schedule = next hot-hours slot, Pick time, Now), or why it could not. */
export const whenValidator = v.optional(
  v.union(
    v.object({
      mode: v.union(v.literal("now"), v.literal("auto"), v.literal("at")),
      runAt: v.number(),
    }),
    v.object({ error: v.string() }),
  ),
);
export type When = NonNullable<Infer<typeof whenValidator>>;
