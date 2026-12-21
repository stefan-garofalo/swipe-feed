// When an approved post or thread goes out. The owner picks Post now (after the short undo hold), Schedule (the next
// hot-hours slot, spaced from every other post) or Pick a time. The slot arithmetic is the pure hot-hours module; this
// reads what it needs from the queue, inside the same transaction that queues the post.
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import type { Cfg } from "../config";
import { FAR_MS, kvGet, kvSet, now, requestsByStatus } from "../db";
import { refuse } from "../errors";
import { textOf } from "../json";
import type { Json } from "../json";
import { read } from "../effect/services";
import { nextSlot } from "./slots";
import type { HotHours } from "./slots";

export const SPACING_KEY = "post_spacing_min";
export const SPACING_RANGE = [30, 360] as const;
const OPEN = ["queued", "claimed", "posting"] as const;
const RECENT_MS = 3 * 86_400_000;

const isPost = (kind: string) => kind === "post" || kind === "thread";

/** A spacing the Activity sheet may set: whole minutes inside SPACING_RANGE. */
export const validSpacing = (value: Json | undefined): value is number =>
  Number.isInteger(value) && Number(value) >= SPACING_RANGE[0] && Number(value) <= SPACING_RANGE[1];

/** Start times taken by posts and threads (waiting, or out in the last 3 days), the last one out, and the spacing. */
export const scheduleState = Effect.fn("Schedule.state")(function* (excludeId?: string) {
  const at = yield* now;
  const open = yield* Effect.forEach(OPEN, requestsByStatus, { concurrency: "unbounded" });
  const occupied: number[] = [];
  for (const row of open.flat()) {
    if (isPost(row.kind) && row.id !== excludeId && Number.isFinite(row.runAt)) {
      occupied.push(row.runAt ?? 0);
    }
  }
  const posted = yield* read((ctx) =>
    ctx.db
      .query("requests")
      .withIndex("byStatusPosted", (q) => q.eq("status", "posted"))
      .order("desc")
      .take(400),
  );
  let lastPosted = 0;
  for (const row of posted) {
    const { postedAt } = row;
    if (isPost(row.kind) && row.id !== excludeId && Number.isFinite(postedAt)) {
      const time = postedAt ?? 0;
      lastPosted = Math.max(lastPosted, time);
      if (time >= at - RECENT_MS) {
        occupied.push(time);
      }
    }
  }
  const spacing = yield* kvGet(SPACING_KEY);
  const stored = spacing?.v;
  return {
    lastPosted,
    occupied,
    spacingMin: Number.isFinite(stored) ? Number(stored) : null,
  };
});

/** The hot-hours window from the server settings, with the Activity sheet's spacing when it set a valid one. */
export const windowOf = (cfg: Cfg, spacingMin: number | null): HotHours => ({
  end: cfg.windowEnd,
  spacingMs: (validSpacing(spacingMin) ? spacingMin : cfg.spacingDefault) * 60_000,
  start: cfg.windowStart,
  timeZone: cfg.timeZone,
});

/** The next free hot-hours slot after the undo hold. */
export const nextAutoSlot = Effect.fn("Schedule.nextAutoSlot")(function* (cfg: Cfg) {
  const state = yield* scheduleState();
  const after = (yield* now) + cfg.holdMs;
  const window = windowOf(cfg, state.spacingMin);
  return yield* Effect.sync(() => nextSlot({ after, occupied: state.occupied, window }));
});

/** A time the owner picked: refused when it does not parse or is more than 60 days out. */
export const pickedTime = Effect.fn("Schedule.pickedTime")(function* (value: Json | undefined) {
  const at = new Date(textOf(value)).getTime();
  if (Number.isNaN(at)) {
    return yield* refuse("bad schedule time");
  }
  if (at - (yield* now) > FAR_MS) {
    return yield* refuse("that time is more than 60 days out, check the year");
  }
  return at;
});

export type WhenMode = "at" | "auto" | "now";

export interface When {
  readonly mode: WhenMode;
  readonly runAt: number;
}

/** What the owner sent with an approval: `when` (now / auto / at) and, for a picked time, `scheduleAt`. */
export interface WhenAsked {
  readonly scheduleAt: Json | undefined;
  readonly when: Json | undefined;
}

const modeOf = ({ scheduleAt, when }: WhenAsked): WhenMode => {
  if (when === "auto" || when === "at" || when === "now") {
    return when;
  }
  // Old clients send only scheduleAt (or nothing for now).
  return Predicate.isTruthy(scheduleAt) ? "at" : "now";
};

/**
 * The run time for a post or thread the owner just approved: 'now' = after the short undo hold, 'auto' = the next
 * hot-hours slot, 'at' = scheduleAt as given.
 */
export const resolveWhen = Effect.fn("Schedule.resolveWhen")(function* (
  asked: WhenAsked,
  cfg: Cfg,
) {
  const mode = modeOf(asked);
  if (mode === "now") {
    return { mode, runAt: (yield* now) + cfg.holdMs } satisfies When;
  }
  if (mode === "auto") {
    return { mode, runAt: yield* nextAutoSlot(cfg) } satisfies When;
  }
  return { mode, runAt: yield* pickedTime(asked.scheduleAt) } satisfies When;
});

/** The Activity sheet's spacing setting: whole minutes inside SPACING_RANGE, else refused. */
export const saveSpacing = Effect.fn("Schedule.saveSpacing")(function* (spacingMin: number) {
  if (!validSpacing(spacingMin)) {
    return yield* refuse(
      `spacingMin must be a whole number from ${SPACING_RANGE[0]} to ${SPACING_RANGE[1]}`,
    );
  }
  yield* kvSet(SPACING_KEY, spacingMin);
  return { ok: true as const, spacingMin };
});
