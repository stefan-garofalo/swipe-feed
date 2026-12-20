// Hot hours applied to the database: which times are taken, and when the next auto-scheduled post may go out.
import { and, eq, gte, inArray, isNotNull, ne } from 'drizzle-orm';
import type { DB } from '../db';
import { requests } from '../db/schema';
import { env } from '../env';
import { now, nowMs } from '../clock';
import { kvGet } from '../feed/common';
import { nextSlot, type HotHours } from './hot-hours';

export const SPACING_RANGE: [number, number] = [30, 360];
export const SPACING_KEY = 'post_spacing_min';

/** Spacing set in the Activity sheet wins over MIN_POST_SPACING_MINUTES. */
export async function spacingMin(db: DB) {
  const row = await kvGet<number>(db, SPACING_KEY);
  const v = Number(row?.v);
  return Number.isInteger(v) && v >= SPACING_RANGE[0] && v <= SPACING_RANGE[1] ? v : env.spacingMin;
}

export async function hotHours(db: DB): Promise<HotHours> {
  return { timeZone: env.timeZone, start: env.windowStart, end: env.windowEnd, spacingMs: (await spacingMin(db)) * 60_000 };
}

const OPEN = ['queued', 'claimed', 'posting'];

/** Start times of standalone posts and threads that went out recently or are waiting to. A thread is one post. */
export async function occupied(db: DB, excludeId?: string | null) {
  const since = new Date(nowMs() - 3 * 86400e3);
  const [open, posted] = await Promise.all([
    db.select({ id: requests.id, at: requests.runAt }).from(requests)
      .where(and(inArray(requests.kind, ['post', 'thread']), inArray(requests.status, OPEN), excludeId ? ne(requests.id, excludeId) : undefined)),
    db.select({ id: requests.id, at: requests.postedAt }).from(requests)
      .where(and(inArray(requests.kind, ['post', 'thread']), eq(requests.status, 'posted'), isNotNull(requests.postedAt), gte(requests.postedAt, since), excludeId ? ne(requests.id, excludeId) : undefined)),
  ]);
  return [...open, ...posted].map(r => r.at?.getTime()).filter((t): t is number => Number.isFinite(t));
}

/** Most recent post that actually went out, excluding one request. */
export async function lastPosted(db: DB, excludeId?: string | null) {
  const rows = await db.select({ at: requests.postedAt }).from(requests)
    .where(and(inArray(requests.kind, ['post', 'thread']), eq(requests.status, 'posted'), isNotNull(requests.postedAt), excludeId ? ne(requests.id, excludeId) : undefined));
  return Math.max(0, ...rows.map(r => r.at!.getTime()));
}

export async function nextAutoSlot(db: DB, excludeId?: string | null, after = nowMs() + env.postNowHoldMs) {
  const [w, occ] = await Promise.all([hotHours(db), occupied(db, excludeId)]);
  return new Date(nextSlot({ after, occupied: occ, window: w }));
}

export type When = { mode: 'now' | 'auto' | 'at'; runAt: Date };

/**
 * The run time for a post or thread the owner just approved.
 * when: 'auto' (default in the app) = next hot-hours slot; 'at' = scheduleAt as given; 'now' = after the short undo hold.
 * Old clients send only scheduleAt (or nothing for now).
 */
export async function resolveWhen(db: DB, b: { when?: unknown; scheduleAt?: unknown }, excludeId?: string | null): Promise<When | { error: string }> {
  const mode = b.when === 'auto' || b.when === 'at' || b.when === 'now' ? b.when : b.scheduleAt ? 'at' : 'now';
  if (mode === 'now') return { mode, runAt: new Date(nowMs() + env.postNowHoldMs) };
  if (mode === 'auto') return { mode, runAt: await nextAutoSlot(db, excludeId) };
  const d = new Date(String(b.scheduleAt ?? ''));
  if (isNaN(+d)) return { error: 'bad schedule time' };
  if (d.getTime() - now().getTime() > 60 * 24 * 3600e3) return { error: 'that time is more than 60 days out, check the year' };
  return { mode, runAt: d };
}
