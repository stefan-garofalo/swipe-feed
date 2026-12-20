// Hot hours: auto-scheduled posts only start inside a daily window in one time zone (15:00-19:00 Europe/Rome by default),
// and at least `spacingMs` apart from every other post that went out or is waiting to go out. Pure functions, no I/O.

export type HotHours = {
  timeZone: string;
  /** minutes after local midnight */
  start: number;
  /** minutes after local midnight; a post may start at exactly this minute */
  end: number;
  spacingMs: number;
};

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(timeZone: string) {
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(timeZone, f);
  }
  return f;
}

/** Wall-clock parts of an instant in a time zone. */
export function zoned(ms: number, timeZone: string) {
  const p: Record<string, number> = {};
  for (const x of fmt(timeZone).formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = +x.value;
  return { y: p.year, m: p.month, d: p.day, h: p.hour % 24, mi: p.minute, s: p.second };
}

/** Offset of the zone from UTC at an instant, in ms (Rome: +1 h in winter, +2 h in summer). */
export function offsetMs(ms: number, timeZone: string) {
  const z = zoned(ms, timeZone);
  return Date.UTC(z.y, z.m - 1, z.d, z.h, z.mi, z.s) - Math.floor(ms / 1000) * 1000;
}

/** The instant a local wall time happens. Times skipped by a DST jump resolve to just after the jump. */
export function zonedToUtc(y: number, m: number, d: number, minuteOfDay: number, timeZone: string) {
  const wall = Date.UTC(y, m - 1, d, 0, minuteOfDay);
  let t = wall - offsetMs(wall, timeZone);
  t = wall - offsetMs(t, timeZone);
  return t;
}

export const minuteOfDay = (ms: number, timeZone: string) => { const z = zoned(ms, timeZone); return z.h * 60 + z.mi; };

export function inWindow(ms: number, w: HotHours) {
  const m = minuteOfDay(ms, w.timeZone);
  return m >= w.start && m <= w.end;
}

/** Window start on the local day of `ms`, `addDays` days later. */
function dayStart(ms: number, w: HotHours, addDays = 0) {
  const z = zoned(ms, w.timeZone);
  const noon = Date.UTC(z.y, z.m - 1, z.d + addDays, 12); // a calendar day, independent of DST
  const n = new Date(noon);
  return zonedToUtc(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate(), w.start, w.timeZone);
}

/** Move a time into the window: before it -> that day's start; after it -> the next day's start. */
export function clampToWindow(ms: number, w: HotHours) {
  const m = minuteOfDay(ms, w.timeZone);
  if (m < w.start) return dayStart(ms, w);
  if (m > w.end) return dayStart(ms, w, 1);
  return ms;
}

const ceilTo = (ms: number, step: number) => Math.ceil(ms / step) * step;

export type SlotOptions = {
  /** earliest allowed start, usually now */
  after: number;
  /** start times of posts that went out or are waiting, any order */
  occupied: number[];
  window: HotHours;
  /** round slots up to this many minutes (default 5) */
  roundMin?: number;
  maxDays?: number;
};

/**
 * The earliest start >= `after` that is inside the window and at least `spacingMs` from every occupied time.
 * The earliest such time is always one of: `after`, a window start, or an occupied time + spacing (each moved
 * into the window), so only those candidates are checked.
 */
export function nextSlot({ after, occupied, window: w, roundMin = 5, maxDays = 60 }: SlotOptions): number {
  if (w.start > w.end) throw new Error('hot hours window start must be before its end');
  const step = Math.max(1, roundMin) * MIN;
  const occ = occupied.filter(Number.isFinite);
  const ok = (t: number) => t >= after && inWindow(t, w) && occ.every(o => Math.abs(t - o) >= w.spacingMs);
  const raw = [after, ...occ.map(o => o + w.spacingMs)];
  for (let k = 0; k <= maxDays; k++) raw.push(dayStart(after, w, k));
  const cands = [...new Set(raw.filter(t => t >= after - DAY).map(t => {
    let c = clampToWindow(Math.max(t, after), w);
    const r = ceilTo(c, step);
    // rounding up may step past the window end; then the next day's start is the candidate
    c = inWindow(r, w) ? r : clampToWindow(r, w);
    return c;
  }))].sort((a, b) => a - b);
  for (const c of cands) if (ok(c)) return c;
  throw new Error(`no free slot in the next ${maxDays} days`);
}

/** True when a post starting at `t` keeps its distance from every other occupied time. */
export const spacedFrom = (t: number, occupied: number[], spacingMs: number) => occupied.every(o => Math.abs(t - o) >= spacingMs);

export function describeWindow(w: HotHours) {
  const f = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return `${f(w.start)}-${f(w.end)} ${w.timeZone}`;
}
