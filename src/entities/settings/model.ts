// Settings the server owns and the phone reads: the hot-hours plan (window, spacing between posts, the "Post now" undo
// hold, the owner's time zone), the caption limit, dry-run mode, how media is stored, and whether X and the pipeline
// webhook are set up. Plus the words the post and thread sheets show about a chosen time.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { formatClock, formatMinutes, formatMoment, minutesInZone, zoneCity } from "@/modules/time";

const orDefault = <S extends Schema.Top>(schema: S, value: S["Encoded"]) =>
  schema.pipe(Schema.withDecodingDefault(Effect.succeed(value)));

export const ScheduleSchema = Schema.Struct({
  dryRun: orDefault(Schema.Boolean, false),
  holdSeconds: orDefault(Schema.Finite, 30),
  spacingMin: orDefault(Schema.Finite, 150),
  timeZone: orDefault(Schema.String, "Europe/Rome"),
  windowEnd: orDefault(Schema.Finite, 1140),
  windowStart: orDefault(Schema.Finite, 900),
});
export type Schedule = typeof ScheduleSchema.Type;

export const DEFAULT_SCHEDULE: Schedule = {
  dryRun: false,
  holdSeconds: 30,
  spacingMin: 150,
  timeZone: "Europe/Rome",
  windowEnd: 1140,
  windowStart: 900,
};

const XConfigSchema = Schema.Struct({
  configured: orDefault(Schema.Boolean, false),
  dryRun: orDefault(Schema.Boolean, false),
});

/** The settings part of GET /api/feed (the live feed carries the cards). */
export const SettingsSchema = Schema.Struct({
  blobAccess: orDefault(Schema.Literals(["private", "public"]), "private"),
  captionMax: orDefault(Schema.Finite, 280),
  schedule: orDefault(ScheduleSchema, {}),
  /** The pipeline webhook is set: edit and batch requests reach the agent without it checking in. */
  webhook: orDefault(Schema.Boolean, false),
  x: orDefault(XConfigSchema, {}),
});
export type Settings = typeof SettingsSchema.Type;

export const DEFAULT_SETTINGS: Settings = {
  blobAccess: "private",
  captionMax: 280,
  schedule: DEFAULT_SCHEDULE,
  webhook: false,
  x: { configured: false, dryRun: false },
};

export const NextSlotSchema = Schema.Struct({
  at: Schema.String,
  schedule: orDefault(Schema.NullOr(ScheduleSchema), null),
});

/** "15:00–19:00 Rome". */
export const windowText = (schedule: Schedule) =>
  `${formatClock(schedule.windowStart)}–${formatClock(schedule.windowEnd)} ${zoneCity(schedule.timeZone)}`;

export interface SlotLine {
  readonly text: string;
  /** The picked time is outside hot hours. */
  readonly warn: boolean;
}

/** What the sheet says under the When choice: Post now, the next hot-hours slot ("auto"), or a picked time ("at"). */
export const slotLine = (
  schedule: Schedule,
  when: "at" | "auto" | "now",
  slot: string | null,
  picked: string | null,
): SlotLine => {
  if (when === "auto") {
    return {
      text:
        slot === null
          ? "Finding the next slot…"
          : `Next free slot: ${formatMoment(slot, schedule.timeZone)} · hot hours ${windowText(schedule)}, ${formatMinutes(schedule.spacingMin)} apart`,
      warn: false,
    };
  }
  if (when === "now") {
    return {
      text: `Goes out in ${schedule.holdSeconds} s, outside the hot-hours plan. Undo until then.`,
      warn: false,
    };
  }
  if (picked === null) {
    return { text: "", warn: false };
  }
  const minutes = minutesInZone(new Date(picked), schedule.timeZone);
  const inside = minutes >= schedule.windowStart && minutes <= schedule.windowEnd;
  return inside
    ? { text: `Inside hot hours (${windowText(schedule)})`, warn: false }
    : {
        text: `Outside hot hours (${windowText(schedule)}): ${formatMoment(picked, schedule.timeZone)} ${zoneCity(schedule.timeZone)} time`,
        warn: true,
      };
};

/** The gap between scheduled posts steps through these minutes. */
export const SPACING_STEPS = [30, 60, 90, 120, 150, 180, 210, 240, 300, 360] as const;
export const SPACING_MIN = 30;
export const SPACING_MAX = 360;

/** The next gap up (+1) or down (-1) from `current`, which may sit between two steps. */
export const stepSpacing = (current: number, direction: -1 | 1) => {
  const at = SPACING_STEPS.findIndex((value) => value >= current);
  let index = at;
  if (at === -1) {
    index = SPACING_STEPS.length - 1;
  } else if (SPACING_STEPS[at] !== current && direction > 0) {
    index = at - 1;
  }
  const next = Math.max(0, Math.min(SPACING_STEPS.length - 1, index + direction));
  return SPACING_STEPS[next] ?? current;
};
