// Hot hours applied to the stored queue: the window with the Activity sheet's spacing, what the app shows about it,
// and when the next auto-scheduled post may go out. The slot arithmetic is the pure convex/lib/schedule/slots.ts.
import { api } from "@convex/_generated/api";
import { describeWindow, nextSlot } from "@convex/lib/schedule/slots";
import type { HotHours } from "@convex/lib/schedule/slots";
import type { Json } from "@convex/lib/json";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { accepted, ConvexBackend } from "../../integrations/convex/backend";
import { AppConfig, convexCfg } from "../../platform/config/app-config";
import type { AppSettings } from "../../platform/config/app-config";
import { BadRequest } from "../../platform/http/errors";
import { SPACING_RANGE } from "./contract";

const validSpacing = (value: Json | undefined): value is number =>
  Number.isInteger(value) && Number(value) >= SPACING_RANGE[0] && Number(value) <= SPACING_RANGE[1];

/** Spacing set in the Activity sheet wins over MIN_POST_SPACING_MINUTES. */
const windowFor = (settings: AppSettings, spacing: number | null): HotHours => ({
  end: settings.window.end,
  spacingMs: (validSpacing(spacing) ? spacing : settings.spacingMin) * 60_000,
  start: settings.window.start,
  timeZone: settings.window.timeZone,
});

/** Start times taken by posts and threads, and the window they are spaced in. */
const scheduleState = Effect.gen(function* () {
  const settings = yield* AppConfig;
  const backend = yield* ConvexBackend;
  const state = yield* backend.query(api.schedule.state, {});
  return { occupied: state.occupied, window: windowFor(settings, state.spacingMin) };
});

/** The spacing in effect, in minutes. */
export const spacingMin = Effect.map(scheduleState, ({ window }) => window.spacingMs / 60_000);

/** The schedule settings the app shows (feed, Activity sheet, post sheet). */
export const scheduleInfo = Effect.gen(function* () {
  const settings = yield* AppConfig;
  const { window } = yield* scheduleState;
  return {
    dryRun: settings.dryRun,
    holdSeconds: settings.postNowHoldMs / 1000,
    spacingDefault: settings.spacingMin,
    spacingMin: window.spacingMs / 60_000,
    spacingRange: [...SPACING_RANGE],
    timeZone: window.timeZone,
    window: describeWindow(window),
    windowEnd: window.end,
    windowStart: window.start,
  };
});

/** The time "Schedule" would pick right now: the next free hot-hours slot after the undo hold. */
export const nextAutoSlot = Effect.gen(function* () {
  const settings = yield* AppConfig;
  const { occupied, window } = yield* scheduleState;
  const now = yield* Clock.currentTimeMillis;
  return yield* Effect.sync(() =>
    nextSlot({ after: now + settings.postNowHoldMs, occupied, window }),
  );
});

/** The Activity sheet's spacing: whole minutes inside SPACING_RANGE, else 400. Convex re-packs the queue with it. */
export const saveSettings = Effect.fn("Schedule.saveSettings")(function* (value: Json | undefined) {
  if (value === undefined) {
    return yield* new BadRequest({ message: "spacingMin required" });
  }
  if (!validSpacing(value)) {
    return yield* new BadRequest({
      message: `spacingMin must be a whole number from ${SPACING_RANGE[0]} to ${SPACING_RANGE[1]}`,
    });
  }
  const backend = yield* ConvexBackend;
  const settings = yield* AppConfig;
  yield* accepted(
    yield* backend.mutation(api.schedule.setSpacing, {
      cfg: convexCfg(settings),
      spacingMin: value,
    }),
  );
  const [schedule, spacing] = yield* Effect.all([scheduleInfo, spacingMin], {
    concurrency: "unbounded",
  });
  return { ok: true, schedule, spacingMin: spacing };
});
