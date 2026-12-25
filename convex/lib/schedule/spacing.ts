// The Activity sheet's gap between posts. Saving a new gap also re-packs the waiting queue in the same transaction, so
// the stored times, the decisions and the publish hand-offs never disagree with the gap the app shows.
import * as Effect from "effect/Effect";
import type { Cfg } from "../config";
import { kvSet, now, requestsByStatus } from "../db";
import type { Req } from "../db";
import { refuse } from "../errors";
import { handOffQueued } from "../handoff";
import { isPostKind, moveTo } from "../requests";
import { repack } from "./slots";
import { scheduleState, SPACING_KEY, SPACING_RANGE, validSpacing, windowOf } from "./when";

/**
 * A post the scheduler placed and may place again: approved with Schedule, not due yet, never claimed. Picked times
 * and "Post now" are the owner's choice, a due post is about to go out, and a claimed one waits for its own retry (or
 * to finish its thread). All of those keep their time, and the others keep their distance from them.
 */
const movable = (row: Req, at: number) =>
  isPostKind(row.kind) &&
  row.scheduleMode === "auto" &&
  (row.runAt ?? 0) > at &&
  (row.claimedAt ?? null) === null;

/** Gives every movable post its slot under `spacingMin`, in queue order, and moves its publish hand-off with it. */
const repackQueue = Effect.fn("Schedule.repackQueue")(function* (spacingMin: number, cfg: Cfg) {
  const at = yield* now;
  const queued = yield* requestsByStatus("queued");
  const rows = queued
    .filter((row) => movable(row, at))
    .toSorted(
      (left, right) => (left.runAt ?? 0) - (right.runAt ?? 0) || left.createdAt - right.createdAt,
    );
  const { occupied } = yield* scheduleState(rows.map((row) => row.id));
  const slots = yield* Effect.sync(() =>
    repack({
      after: at + cfg.holdMs,
      fixed: occupied,
      times: rows.map((row) => row.runAt ?? 0),
      window: windowOf(cfg, spacingMin),
    }),
  );
  yield* Effect.forEach(
    rows,
    (row, index) => {
      const runAt = slots[index] ?? row.runAt ?? at;
      return runAt === row.runAt
        ? Effect.void
        : Effect.andThen(moveTo(row, runAt, at), handOffQueued(row.id, cfg));
    },
    { discard: true },
  );
});

/**
 * Saves the gap: whole minutes inside SPACING_RANGE, else refused. A gap that differs from the one in effect re-packs
 * the waiting posts; saving the same one again moves nothing.
 */
export const saveSpacing = Effect.fn("Schedule.saveSpacing")(function* (
  spacingMin: number,
  cfg: Cfg,
) {
  if (!validSpacing(spacingMin)) {
    return yield* refuse(
      `spacingMin must be a whole number from ${SPACING_RANGE[0]} to ${SPACING_RANGE[1]}`,
    );
  }
  const before = yield* scheduleState();
  yield* kvSet(SPACING_KEY, spacingMin);
  if (windowOf(cfg, before.spacingMin).spacingMs !== windowOf(cfg, spacingMin).spacingMs) {
    yield* repackQueue(spacingMin, cfg);
  }
  return { ok: true as const, spacingMin };
});
