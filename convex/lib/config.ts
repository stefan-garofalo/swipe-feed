// Settings the Next.js server passes on each call that needs them (or signs into the phone's owner token). They come
// from the Vercel environment, so there is one source of truth for the caption limit, the hot-hours window and the
// public app URL; Convex itself only needs CONVEX_SERVER_SECRET and the agent webhook settings.
import { v } from "convex/values";
import type { Infer } from "convex/values";
import * as Schema from "effect/Schema";

export const cfgValidator = v.object({
  appUrl: v.string(),
  captionMax: v.number(),
  /** "Post now" undo hold (POST_NOW_HOLD_SECONDS), in ms. */
  holdMs: v.number(),
  /** MIN_POST_SPACING_MINUTES, used when the Activity sheet has not set one. */
  spacingDefault: v.number(),
  timeZone: v.string(),
  /** Hot hours (POST_WINDOW_START / _END), in minutes after local midnight. */
  windowEnd: v.number(),
  windowStart: v.number(),
});
export type Cfg = Infer<typeof cfgValidator>;

/** The same settings, decoded from the payload of a phone's owner token. */
export const CfgSchema = Schema.Struct({
  appUrl: Schema.String,
  captionMax: Schema.Finite,
  holdMs: Schema.Finite,
  spacingDefault: Schema.Finite,
  timeZone: Schema.String,
  windowEnd: Schema.Finite,
  windowStart: Schema.Finite,
});
