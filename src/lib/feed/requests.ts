// Requests: posts and threads waiting for the publisher, and edit/batch requests waiting for your agent.
import { and, desc, eq, gt, inArray, lte, ne, sql } from 'drizzle-orm';
import type { DB } from '../db';
import { decisions, items, requests, threads, xPosts } from '../db/schema';
import { iso, now } from '../clock';
import { env } from '../env';
import { bad, httpsUrl, json } from '../http';
import { describeWindow } from '../schedule/hot-hours';
import { hotHours, SPACING_KEY, SPACING_RANGE, spacingMin } from '../schedule/service';
import { itemsById, kvSet, mediaPath } from './common';

const IN_FLIGHT = ['queued', 'claimed', 'posting'];
const isPostKind = (k: string) => k === 'post' || k === 'thread';

export async function requestAction(db: DB, b: { id?: unknown; action?: unknown; scheduleAt?: unknown }): Promise<Response> {
  const id = String(b.id ?? ''), t = now();
  if (b.action === 'cancel') return cancel(db, id);
  const [r] = await db.select().from(requests).where(eq(requests.id, id));
  if (!r) return bad('unknown request', 404);
  if (b.action === 'retry') {
    if (r.status !== 'failed') return bad('only failed requests can be retried', 409);
    await db.transaction(async tx => {
      await tx.update(requests).set({ status: 'queued', result: null, runAt: t, lockToken: null, updatedAt: t }).where(eq(requests.id, r.id));
      // Retry is you saying you checked X: parts whose outcome was unknown may be sent again. Parts known to be up never are.
      await tx.delete(xPosts).where(and(eq(xPosts.requestId, r.id), eq(xPosts.status, 'unknown')));
      if (isPostKind(r.kind)) await tx.update(decisions).set({ status: 'queued', error: null, updatedAt: t }).where(and(eq(decisions.requestId, r.id), ne(decisions.status, 'posted')));
      if (r.kind === 'thread') await tx.update(threads).set({ status: 'queued', updatedAt: t }).where(eq(threads.requestId, r.id));
    });
    return json({ ok: true });
  }
  if (b.action === 'reschedule' && isPostKind(r.kind)) {
    const d = new Date(String(b.scheduleAt ?? ''));
    if (isNaN(+d)) return bad('bad schedule time');
    if (d.getTime() - t.getTime() > 60 * 24 * 3600e3) return bad('that time is more than 60 days out, check the year');
    const u = await db.update(requests).set({ runAt: d, scheduleMode: 'at', updatedAt: t }).where(and(eq(requests.id, r.id), eq(requests.status, 'queued'))).returning({ id: requests.id });
    if (!u.length) return bad('already started', 409);
    await db.update(decisions).set({ scheduleAt: d, status: 'scheduled', updatedAt: t }).where(eq(decisions.requestId, r.id));
    return json({ ok: true });
  }
  return bad('unknown action');
}

/**
 * Undo works until the post is handed to X: queued, claimed, or uploading media. Once the publisher has written its
 * ledger row for the API call (same row lock as this), it is too late. A thread with parts already up stops instead.
 */
async function cancel(db: DB, id: string): Promise<Response> {
  return db.transaction(async tx => {
    const t = now();
    const [r] = await tx.select().from(requests).where(eq(requests.id, id)).for('update');
    if (!r) return bad('unknown request', 404);
    const isPost = isPostKind(r.kind), inFlight = IN_FLIGHT.includes(r.status);
    if (!(isPost ? inFlight || r.status === 'failed' : r.status === 'queued')) return bad(r.status === 'posted' ? 'already posted' : 'already started', 409);
    if (isPost) {
      const sending = await tx.select({ i: xPosts.partIndex, status: xPosts.status }).from(xPosts).where(and(eq(xPosts.requestId, r.id), eq(xPosts.status, 'pending')));
      if (sending.length) return bad('it is being sent to X right now, too late to undo', 409);
    }
    if (r.kind === 'thread') {
      const [th] = await tx.select().from(threads).where(eq(threads.requestId, r.id));
      const ps = th?.parts || [], up = ps.filter(p => p.tweetId || p.url).length;
      if (up) {
        if (!inFlight) return bad('part of this thread is already on X, use Retry to finish it', 409);
        const msg = `Stopped by you: ${up} of ${ps.length} posts are up. Retry finishes the rest.`;
        await tx.update(requests).set({ status: 'failed', result: msg, lockToken: null, updatedAt: t }).where(eq(requests.id, r.id));
        await tx.update(decisions).set({ status: 'failed', error: msg, updatedAt: t }).where(and(eq(decisions.requestId, r.id), ne(decisions.status, 'posted')));
        await tx.update(threads).set({ status: 'failed', updatedAt: t }).where(eq(threads.requestId, r.id));
        return json({ ok: true, stopped: true, up, of: ps.length });
      }
    } else if (r.kind === 'post') {
      const up = await tx.select({ url: xPosts.url }).from(xPosts).where(and(eq(xPosts.requestId, r.id), eq(xPosts.status, 'posted')));
      if (up.length) return bad('already posted', 409);
    }
    await tx.update(requests).set({ status: 'canceled', lockToken: null, updatedAt: t }).where(eq(requests.id, r.id));
    if (r.kind === 'post') {
      const c = String(r.payload?.caption ?? ''); // keep the text you wrote
      if (c && r.itemId) await tx.update(items).set({ caption: c }).where(eq(items.id, r.itemId));
    }
    if (r.itemId) await tx.delete(decisions).where(and(eq(decisions.itemId, r.itemId), eq(decisions.requestId, r.id)));
    if (r.kind === 'thread') {
      await tx.delete(decisions).where(eq(decisions.requestId, r.id));
      await tx.update(threads).set({ status: 'draft', requestId: null, updatedAt: t }).where(eq(threads.requestId, r.id));
    }
    return json({ ok: true });
  });
}

export async function activity(db: DB) {
  const rows = await db.select({
    r: requests, num: items.num, title: items.title, thumb: items.thumb, media: items.media, ikind: items.kind, tweetUrl: decisions.tweetUrl, threadUrl: threads.url,
  }).from(requests)
    .leftJoin(items, eq(items.id, requests.itemId))
    .leftJoin(decisions, and(eq(decisions.itemId, requests.itemId), eq(decisions.requestId, requests.id)))
    .leftJoin(threads, eq(threads.requestId, requests.id))
    .where(ne(requests.status, 'canceled')).orderBy(desc(requests.createdAt)).limit(80);
  const firstIds = rows.filter(x => x.r.kind === 'thread').map(x => (x.r.payload?.parts || []).find((p: any) => p.itemId)?.itemId);
  const firsts = await itemsById(db, firstIds);
  return rows.map(({ r, ...x }) => {
    const p = r.payload || {}, first = r.kind === 'thread' ? firsts[(p.parts || []).find((q: any) => q.itemId)?.itemId] : null;
    const thumb = first ? first.thumb || (first.kind === 'still' ? first.media : null) : x.thumb || (x.ikind === 'still' ? x.media : null);
    return {
      id: r.id, kind: r.kind, status: r.status, result: r.result, itemId: r.itemId, num: x.num, title: x.title, thumb: mediaPath(thumb), payload: p,
      runAt: iso(r.runAt), when: r.scheduleMode, url: httpsUrl(x.tweetUrl || x.threadUrl), created: iso(r.createdAt), updated: iso(r.updatedAt),
    };
  });
}

/** Drag to reorder in the Activity sheet: the waiting posts keep the same set of times, handed out in the new order. */
export async function reorder(db: DB, b: { ids?: unknown }) {
  const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))] : [];
  if (ids.length < 2 || ids.length > 90) return bad('ids must list 2 to 90 waiting posts');
  const t = now();
  return db.transaction(async tx => {
    const rows = await tx.select({ id: requests.id, runAt: requests.runAt }).from(requests)
      .where(and(inArray(requests.kind, ['post', 'thread']), eq(requests.status, 'queued'), gt(requests.runAt, t), inArray(requests.id, ids))).for('update');
    if (rows.length !== ids.length) return bad('The queue changed, try again', 409);
    const times = rows.map(r => r.runAt!).sort((a, b) => +a - +b);
    for (const [i, id] of ids.entries()) {
      await tx.update(requests).set({ runAt: times[i], updatedAt: t }).where(and(eq(requests.id, id), eq(requests.status, 'queued')));
      await tx.update(decisions).set({ scheduleAt: times[i], updatedAt: t }).where(and(eq(decisions.requestId, id), inArray(decisions.status, ['queued', 'scheduled'])));
    }
    return json({ ok: true, order: ids.map((id, i) => ({ id, runAt: times[i].toISOString() })) });
  });
}

export async function scheduleInfo(db: DB) {
  const w = await hotHours(db);
  return { window: describeWindow(w), timeZone: w.timeZone, windowStart: w.start, windowEnd: w.end, spacingMin: w.spacingMs / 60000, spacingDefault: env.spacingMin, spacingRange: SPACING_RANGE, holdSeconds: env.postNowHoldMs / 1000, dryRun: env.dryRun };
}

export async function saveSettings(db: DB, b: { spacingMin?: unknown }) {
  if (b.spacingMin === undefined) return bad('spacingMin required');
  const v = b.spacingMin;
  if (!(Number.isInteger(v) && (v as number) >= SPACING_RANGE[0] && (v as number) <= SPACING_RANGE[1])) return bad(`spacingMin must be a whole number from ${SPACING_RANGE[0]} to ${SPACING_RANGE[1]}`);
  await kvSet(db, SPACING_KEY, v);
  return json({ ok: true, spacingMin: await spacingMin(db), schedule: await scheduleInfo(db) });
}

// ---- agent side of edit and batch requests (posts and threads are published by the server, see publish/) ----
export async function agentPending(db: DB) {
  const rows = await db.select({ r: requests, num: items.num, title: items.title, media: items.media }).from(requests).leftJoin(items, eq(items.id, requests.itemId))
    .where(and(inArray(requests.kind, ['edit', 'batch']), eq(requests.status, 'queued'), lte(requests.runAt, now()))).orderBy(requests.runAt, requests.createdAt).limit(20);
  return json({ requests: rows.map(x => ({ ...x.r, runAt: iso(x.r.runAt), createdAt: iso(x.r.createdAt), updatedAt: iso(x.r.updatedAt), num: x.num, title: x.title, media: x.media, images: refUrls(x.r.payload?.images) })) });
}

export const refUrls = (keys: unknown) => (Array.isArray(keys) ? keys : []).map(k => `${env.appUrl}${mediaPath(String(k))}`);

export async function agentClaim(db: DB, b: { id?: unknown }) {
  const t = now();
  const r = await db.update(requests).set({ status: 'claimed', claimedAt: t, updatedAt: t })
    .where(and(eq(requests.id, String(b.id ?? '')), eq(requests.status, 'queued'), inArray(requests.kind, ['edit', 'batch']))).returning({ id: requests.id });
  return json({ ok: r.length === 1 });
}

const AGENT_STATUSES = ['claimed', 'sent', 'working', 'done', 'failed', 'queued'];
export async function agentStatus(db: DB, b: { id?: unknown; status?: unknown; result?: unknown }) {
  const [r] = await db.select().from(requests).where(eq(requests.id, String(b.id ?? '')));
  if (!r) return bad('unknown request', 404);
  if (isPostKind(r.kind)) return bad('posts and threads are published by the server; nothing to report', 409);
  const status = String(b.status ?? '');
  if (!AGENT_STATUSES.includes(status)) return bad('bad status');
  if (r.status === 'canceled') return json({ ok: true, ignored: true }); // your Cancel wins over a late report
  const result = b.result == null ? null : String(b.result).slice(0, 2000);
  await db.update(requests).set({
    status, result: result ?? sql`${requests.result}`, attempts: sql`${requests.attempts} + ${status === 'failed' ? 1 : 0}`, updatedAt: now(),
  }).where(eq(requests.id, r.id));
  return json({ ok: true });
}

export async function requestStatus(db: DB, id: string) {
  const [r] = await db.select({ id: requests.id, kind: requests.kind, status: requests.status, result: requests.result, runAt: requests.runAt, xTweetId: requests.xTweetId }).from(requests).where(eq(requests.id, id));
  return r ? json({ ...r, runAt: iso(r.runAt) }) : bad('unknown request', 404);
}

/** Posted ledger in the shape analytics/lib/from_feed.py reads: {caption hash: {request, num, url, outcome, at}}. */
export async function ledger(db: DB) {
  const rows = await db.select().from(xPosts).where(eq(xPosts.dry, false)).orderBy(xPosts.createdAt);
  const out: Record<string, unknown> = {};
  for (const r of rows) out[r.captionHash] = { request: r.requestId, part: r.partIndex, num: r.num, url: r.url, outcome: r.status === 'posted' ? 'posted' : 'unknown', at: iso(r.createdAt) };
  return json(out);
}
