import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import type { DB } from '../db';
import { decisions, items, kv, requests, type Item, type ScheduleMode, type Thread } from '../db/schema';
import { iso, now } from '../clock';

/** Media is always served through the authenticated /api/media route (the Blob store can stay private). */
export const mediaPath = (key: string | null | undefined) => (key ? '/api/media/' + key.split('/').map(encodeURIComponent).join('/') : null);

export function itemOut(r: Item & { tstatus?: string | null }) {
  return {
    id: r.id, num: r.num, batch: r.batch, title: r.title, caption: r.caption, alts: r.alts || [], numbers: r.numbers, source: r.source,
    kind: r.kind, aspect: r.aspect, edited: !!r.edited, media: mediaPath(r.media), thumb: mediaPath(r.thumb) || (r.kind === 'still' ? mediaPath(r.media) : null),
    version: r.version, created: iso(r.created), deferred: iso(r.deferredAt), inThread: r.tstatus || null, quote: r.quote || null,
  };
}
export type ItemOut = ReturnType<typeof itemOut>;

export type ItemWithDecision = Item & { dstatus: string | null; drequest: string | null };

export async function itemsById(db: DB, ids: (string | null | undefined)[]) {
  const out: Record<string, ItemWithDecision> = {};
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return out;
  const rows = await db.select({ i: items, dstatus: decisions.status, drequest: decisions.requestId })
    .from(items).leftJoin(decisions, eq(decisions.itemId, items.id)).where(inArray(items.id, list));
  for (const r of rows) out[r.i.id] = { ...r.i, dstatus: r.dstatus, drequest: r.drequest };
  return out;
}

export async function threadOut(db: DB, t: Thread) {
  const parts = t.parts || [], byId = await itemsById(db, parts.map(p => p.itemId));
  return {
    id: 'thread:' + t.id, thread: true as const, threadId: t.id, title: t.title || 'Thread', batch: t.batch, status: t.status, version: t.version,
    deferred: iso(t.deferredAt), created: iso(t.createdAt), updated: iso(t.updatedAt), url: t.url || null,
    parts: parts.map(p => {
      const i = p.itemId ? byId[p.itemId] : null;
      return {
        itemId: p.itemId || null, text: p.text || '', url: p.url || null,
        ...(i ? { num: i.num, kind: i.kind, aspect: i.aspect, itemTitle: i.title, media: mediaPath(i.media), thumb: mediaPath(i.thumb) || (i.kind === 'still' ? mediaPath(i.media) : null), alts: i.alts || [], numbers: i.numbers, source: i.source } : {}),
      };
    }),
  };
}

export async function newRequest(db: DB, kind: string, itemId: string | null, payload: Record<string, unknown>, runAt?: Date | null, extra: { scheduleMode?: ScheduleMode; idempotencyKey?: string | null } = {}) {
  const id = randomUUID(), t = now();
  await db.insert(requests).values({
    id, kind, itemId, payload, status: 'queued', runAt: runAt || t, createdAt: t, updatedAt: t,
    scheduleMode: extra.scheduleMode ?? null, idempotencyKey: extra.idempotencyKey ?? null,
  });
  return id;
}

export async function kvGet<T = unknown>(db: DB, k: string): Promise<{ v: T; at: Date | null } | null> {
  const [r] = await db.select().from(kv).where(eq(kv.k, k));
  return r ? { v: r.v as T, at: r.at } : null;
}
export async function kvSet(db: DB, k: string, v: unknown) {
  const at = now();
  await db.insert(kv).values({ k, v, at }).onConflictDoUpdate({ target: kv.k, set: { v, at } });
}

/** Reference images attached to an edit or batch: Blob pathnames under refs/ created by /api/upload. */
export const refKeys = (v: unknown) => (Array.isArray(v) ? v : []).filter((k): k is string => typeof k === 'string' && /^refs\/[\w.\-/]+$/.test(k) && !k.includes('..')).slice(0, 8);

export const FAR_MS = 60 * 24 * 3600e3;
export const tooFar = (d: Date) => d.getTime() - now().getTime() > FAR_MS;
