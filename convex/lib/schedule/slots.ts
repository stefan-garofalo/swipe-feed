// Hot hours: auto-scheduled posts only start inside a daily window in one time zone (15:00-19:00 Europe/Rome by default),
// and at least `spacingMs` apart from every other post that went out or is waiting to go out. Pure functions, no I/O.

export interface HotHours {
  timeZone: string;
  /** minutes after local midnight */
  start: number;
  /** minutes after local midnight; a post may start at exactly this minute */
  end: number;
  spacingMs: number;
}

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const fmtCache = new Map<string, Intl.DateTimeFormat>();
const fmt = (timeZone: string) => {
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
      minute: "2-digit",
      month: "2-digit",
      second: "2-digit",
      timeZone,
      year: "numeric",
    });
    fmtCache.set(timeZone, f);
  }
  return f;
};

/** Wall-clock parts of an instant in a time zone. */
export const zoned = (ms: number, timeZone: string) => {
  const p: Record<string, number> = {};
  for (const x of fmt(timeZone).formatToParts(new Date(ms))) {
    if (x.type !== "literal") {
      p[x.type] = +x.value;
    }
  }
  return { d: p.day, h: p.hour % 24, m: p.month, mi: p.minute, s: p.second, y: p.year };
};

/** Offset of the zone from UTC at an instant, in ms (Rome: +1 h in winter, +2 h in summer). */
export const offsetMs = (ms: number, timeZone: string) => {
  const z = zoned(ms, timeZone);
  return Date.UTC(z.y, z.m - 1, z.d, z.h, z.mi, z.s) - Math.floor(ms / 1000) * 1000;
};

/** The instant a local wall time happens. Times skipped by a DST jump resolve to just after the jump. */
export const zonedToUtc = (
  y: number,
  m: number,
  d: number,
  minuteOfDay: number,
  timeZone: string,
) => {
  const wall = Date.UTC(y, m - 1, d, 0, minuteOfDay);
  let t = wall - offsetMs(wall, timeZone);
  t = wall - offsetMs(t, timeZone);
  return t;
};

export const minuteOfDay = (ms: number, timeZone: string) => {
  const z = zoned(ms, timeZone);
  return z.h * 60 + z.mi;
};

export const inWindow = (ms: number, w: HotHours) => {
  const m = minuteOfDay(ms, w.timeZone);
  return m >= w.start && m <= w.end;
};

/** Window start on the local day of `ms`, `addDays` days later. */
const dayStart = (ms: number, w: HotHours, addDays = 0) => {
  const z = zoned(ms, w.timeZone);
  // a calendar day, independent of DST
  const noon = Date.UTC(z.y, z.m - 1, z.d + addDays, 12);
  const n = new Date(noon);
  return zonedToUtc(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate(), w.start, w.timeZone);
};

/** Move a time into the window: before it -> that day's start; after it -> the next day's start. */
export const clampToWindow = (ms: number, w: HotHours) => {
  const m = minuteOfDay(ms, w.timeZone);
  if (m < w.start) {
    return dayStart(ms, w);
  }
  if (m > w.end) {
    return dayStart(ms, w, 1);
  }
  return ms;
};

const ceilTo = (ms: number, step: number) => Math.ceil(ms / step) * step;

export interface SlotOptions {
  /** earliest allowed start, usually now */
  after: number;
  /** start times of posts that went out or are waiting, any order */
  occupied: number[];
  window: HotHours;
  /** round slots up to this many minutes (default 5) */
  roundMin?: number;
  maxDays?: number;
}

/**
 * The earliest start >= `after` that is inside the window and at least `spacingMs` from every occupied time.
 * The earliest such time is always one of: `after`, a window start, or an occupied time + spacing (each moved
 * into the window), so only those candidates are checked.
 */
export const nextSlot = ({
  after,
  occupied,
  window: w,
  roundMin = 5,
  maxDays = 60,
}: SlotOptions): number => {
  if (w.start > w.end) {
    throw new Error("hot hours window start must be before its end");
  }
  const step = Math.max(1, roundMin) * MIN;
  const occ = occupied.filter(Number.isFinite);
  const ok = (t: number) =>
    t >= after && inWindow(t, w) && occ.every((o) => Math.abs(t - o) >= w.spacingMs);
  const raw = [
    after,
    ...occ.map((o) => o + w.spacingMs),
    ...Array.from({ length: maxDays + 1 }, (_, k) => dayStart(after, w, k)),
  ];
  const cands = [
    ...new Set(
      raw
        .filter((t) => t >= after - DAY)
        .map((t) => {
          let c = clampToWindow(Math.max(t, after), w);
          const r = ceilTo(c, step);
          // rounding up may step past the window end; then the next day's start is the candidate
          c = inWindow(r, w) ? r : clampToWindow(r, w);
          return c;
        }),
    ),
  ].toSorted((a, b) => a - b);
  for (const c of cands) {
    if (ok(c)) {
      return c;
    }
  }
  throw new Error(`no free slot in the next ${maxDays} days`);
};

export interface RepackOptions {
  /** earliest allowed start for the first post */
  after: number;
  /** start times that stay where they are, any order */
  fixed: number[];
  /** current start times of the posts to place, in queue order (ascending) */
  times: number[];
  window: HotHours;
}

/**
 * New start times for a waiting queue, in the same order: each post takes the first slot after the post before it.
 * A post never moves ahead of a fixed time it was behind; it moves behind one it was ahead of only when it no longer
 * fits in front of it.
 */
export const repack = ({ after, fixed, times, window }: RepackOptions): number[] => {
  const placed: number[] = [];
  let from = after;
  for (const time of times) {
    from = Math.max(from, ...fixed.filter((o) => o <= time));
    from = nextSlot({ after: from, occupied: [...fixed, ...placed.slice(-1)], window });
    placed.push(from);
  }
  return placed;
};

/** True when a post starting at `t` keeps its distance from every other occupied time. */
export const spacedFrom = (t: number, occupied: number[], spacingMs: number) =>
  occupied.every((o) => Math.abs(t - o) >= spacingMs);

/** Minutes after midnight as HH:MM. */
const clock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export const describeWindow = (w: HotHours) => `${clock(w.start)}-${clock(w.end)} ${w.timeZone}`;
