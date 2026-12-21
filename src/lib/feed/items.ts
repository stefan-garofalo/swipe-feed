// The feed: undecided drafts and drafted threads, Later, Skipped/Restore, the owner's decisions and the agent's upserts.
// Ported from site/worker/index.js with the same semantics.
import { and, asc, count, desc, eq, inArray, isNull, max, notInArray, sql } from 'drizzle-orm';
import type { DB } from '../db';
import { decisions, items, kv, media, rejectionReasons, requests, threads, type Quote } from '../db/schema';
import { iso, now } from '../clock';
import { env } from '../env';
import { bad, json } from '../http';
import { quoteUrl, xLength } from '../x/text';
import { resolveWhen } from '../schedule/service';
import { notifyNewDrafts } from '../push';
import { itemOut, kvGet, newRequest, refKeys, threadOut } from './common';
import { clearRejection, rejectionOut, saveRejectionForPass } from './rejections';
import { requestAction } from './requests';

/** Undecided first (restored ones on top, then newest), then the ones sent to Later, oldest deferral first. Draft threads lead. */
export async function feed(db: DB) {
  const rows = await db.select({ i: items, tstatus: threads.status }).from(items)
    .leftJoin(decisions, eq(decisions.itemId, items.id))
    .leftJoin(threads, eq(threads.id, items.threadId))
    .where(isNull(decisions.itemId))
    .orderBy(sql`${items.deferredAt} is not null`, asc(items.deferredAt), sql`${items.restoredAt} desc nulls last`, sql`${items.created} desc nulls last`, desc(items.num));
  const its = rows.map(r => itemOut({ ...r.i, tstatus: r.tstatus }));
  const ts = await db.select().from(threads).where(eq(threads.status, 'draft'))
    .orderBy(sql`${threads.deferredAt} is not null`, asc(threads.deferredAt), desc(threads.createdAt));
  const cards = await Promise.all(ts.map(t => threadOut(db, t)));
  return [...cards.filter(c => !c.deferred), ...its.filter(i => !i.deferred), ...cards.filter(c => c.deferred), ...its.filter(i => i.deferred)];
}

const DONE = ['done', 'posted', 'canceled'];
export async function openCounts(db: DB) {
  const [r] = await db.select({
    n: count(), f: sql<number>`count(*) filter (where ${requests.status} = 'failed')`.mapWith(Number),
  }).from(requests).where(notInArray(requests.status, DONE));
  return { open: r?.n || 0, failed: r?.f || 0 };
}

export async function agentSeen(db: DB) {
  const row = await kvGet(db, 'agent');
  return row ? { at: iso(row.at), info: row.v } : null;
}

/** Status line data: the agent's and the publisher's last check-in, and how long work has been waiting for them. */
export async function health(db: DB) {
  const [agent, pub, [waiting], [overdue]] = await Promise.all([
    agentSeen(db), kvGet(db, 'publisher'),
    db.select({ at: sql<Date | null>`min(${requests.createdAt})` }).from(requests).where(and(inArray(requests.kind, ['edit', 'batch']), eq(requests.status, 'queued'))),
    db.select({ at: sql<Date | null>`min(${requests.runAt})` }).from(requests).where(and(inArray(requests.kind, ['post', 'thread']), eq(requests.status, 'queued'))),
  ]);
  const d = (v: unknown) => (v ? new Date(v as string) : null);
  return { agent, publisher: pub ? { at: iso(pub.at), info: pub.v } : null, waitingSince: iso(d(waiting?.at)), dueSince: iso(d(overdue?.at)), webhook: !!env.webhookUrl };
}

/** Cheap change check the open app polls every few seconds; it fetches /api/feed only when the feed signature changes. */
export async function pulse(db: DB) {
  const [[f], [r], [th], counts, h] = await Promise.all([
    db.select({ n: count(), v: max(items.version), u: max(items.updatedAt), da: max(items.deferredAt), ra: max(items.restoredAt) })
      .from(items).leftJoin(decisions, eq(decisions.itemId, items.id)).where(isNull(decisions.itemId)),
    db.select({ n: count(), u: max(requests.updatedAt) }).from(requests),
    db.select({ n: count(), v: max(threads.version), u: max(threads.updatedAt) }).from(threads).where(eq(threads.status, 'draft')),
    openCounts(db), health(db),
  ]);
  const s = (x: unknown) => (x instanceof Date ? x.toISOString() : x ?? '');
  return {
    feed: [f.n, f.v, f.u, f.da, f.ra, th.n, th.v, th.u].map(s).join('|'),
    reqs: [r.n, r.u].map(s).join('|'),
    ...h, ...counts,
  };
}

/** Later: move an undecided card to the back of the queue. No decision row, nothing for the publisher. */
export async function defer(db: DB, b: { id?: unknown; undo?: unknown; prev?: unknown }) {
  const [item] = await db.select({ id: items.id, status: decisions.status }).from(items)
    .leftJoin(decisions, eq(decisions.itemId, items.id)).where(eq(items.id, String(b.id ?? '')));
  if (!item) return bad('unknown item', 404);
  if (item.status) return bad('already decided', 409);
  let at: Date | null = now();
  if (b.undo) { const d = b.prev ? new Date(String(b.prev)) : null; at = d && !isNaN(+d) ? d : null; }
  await db.update(items).set({ deferredAt: at }).where(eq(items.id, item.id));
  return json({ ok: true, deferred: iso(at) });
}

/** Skipped: items whose decision is a plain skip ('pass', never a post or edit), newest skip first. */
export async function skipped(db: DB, url: URL) {
  const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '', 10) || 0), limit = 50;
  const where = and(eq(decisions.status, 'pass'), isNull(decisions.requestId));
  const [rows, [cnt]] = await Promise.all([
    db.select({ i: items, at: decisions.updatedAt, note: decisions.note, rej: rejectionReasons }).from(decisions)
      .innerJoin(items, eq(items.id, decisions.itemId))
      .leftJoin(rejectionReasons, eq(rejectionReasons.itemId, decisions.itemId))
      .where(where).orderBy(desc(decisions.updatedAt), desc(items.num)).limit(limit).offset(offset),
    db.select({ n: count() }).from(decisions).innerJoin(items, eq(items.id, decisions.itemId)).where(where),
  ]);
  return json({
    items: rows.map(r => ({
      ...itemOut(r.i),
      skippedAt: iso(r.at),
      imported: r.note === 'imported',
      rejection: r.rej ? rejectionOut(r.rej) : null,
    })),
    total: cnt?.n || 0, offset, limit,
  });
}

/** Restore a skipped item: only a 'pass' decision with no request is deleted, so posted/queued/edit items can't be touched. */
export async function restore(db: DB, b: { id?: unknown }) {
  const id = String(b.id ?? ''), t = now();
  const del = await db.delete(decisions).where(and(eq(decisions.itemId, id), eq(decisions.status, 'pass'), isNull(decisions.requestId))).returning({ id: decisions.itemId });
  if (!del.length) return bad('not a skipped item (posted or in progress?)', 409);
  await clearRejection(db, id);
  // restored_at keeps the agent's sync from re-importing an old skip mark for it
  const [item] = await db.update(items).set({ restoredAt: t, deferredAt: null }).where(eq(items.id, id)).returning();
  return json({ ok: true, item: item && itemOut(item) });
}

async function setDecision(db: DB, v: typeof decisions.$inferInsert) {
  const row = { caption: null, note: null, scheduleAt: null, tweetUrl: null, xTweetId: null, error: null, requestId: null, ...v };
  await db.insert(decisions).values(row).onConflictDoUpdate({ target: decisions.itemId, set: row });
}

export async function decide(db: DB, b: Record<string, any>) {
  const [item] = await db.select().from(items).where(eq(items.id, String(b.id ?? '')));
  if (!item) return bad('unknown item', 404);
  const t = now();
  if (b.action === 'pass') {
    await setDecision(db, { itemId: item.id, status: 'pass', version: item.version, updatedAt: t });
    const reason = typeof b.reason === 'string' ? b.reason : '';
    const rejection = reason.trim() ? await saveRejectionForPass(db, item.id, reason) : null;
    return json({ ok: true, ...(rejection ? { rejection } : {}) });
  }
  if (b.action === 'undo') {
    const [d] = await db.select().from(decisions).where(eq(decisions.itemId, item.id));
    if (!d) return json({ ok: true });
    if (d.requestId) {
      const c = await requestAction(db, { id: d.requestId, action: 'cancel' });
      if (!c.ok) return c;
    }
    await db.delete(decisions).where(eq(decisions.itemId, item.id));
    await clearRejection(db, item.id);
    await db.update(items).set({ deferredAt: null }).where(eq(items.id, item.id));
    return json({ ok: true });
  }
  if (b.action === 'edit') {
    const images = refKeys(b.images);
    const note = String(b.note ?? '').trim().slice(0, 4000) || (images.length ? '(see the reference images)' : '');
    if (!note) return bad('describe the edit');
    const rid = await newRequest(db, 'edit', item.id, { piece: item.num, title: item.title, text: note, ...(images.length ? { images } : {}) });
    await setDecision(db, { itemId: item.id, status: 'edit', note, version: item.version, requestId: rid, updatedAt: t });
    return json({ ok: true, requestId: rid, relay: true });
  }
  if (b.action === 'post') {
    const caption = String(b.caption ?? '').trim();
    if (!caption) return bad('caption is empty');
    if (xLength(caption) > env.captionMax) return bad(`caption is over ${env.captionMax} characters`);
    const key = typeof b.key === 'string' && /^[\w-]{8,80}$/.test(b.key) ? b.key : null;
    // The phone retries a POST after a network drop: if the first try landed, hand back that request instead of queueing a second post.
    if (key) {
      const [dup] = await db.select({ id: requests.id, runAt: requests.runAt, mode: requests.scheduleMode }).from(requests).where(eq(requests.idempotencyKey, key));
      if (dup) return json({ ok: true, requestId: dup.id, runAt: iso(dup.runAt), when: dup.mode, duplicate: true });
    }
    const [prev] = await db.select({ rid: decisions.requestId, caption: decisions.caption, status: requests.status, runAt: requests.runAt, mode: requests.scheduleMode })
      .from(decisions).innerJoin(requests, eq(requests.id, decisions.requestId)).where(eq(decisions.itemId, item.id));
    if (prev && prev.caption === caption && ['queued', 'claimed', 'posting', 'posted'].includes(prev.status)) return json({ ok: true, requestId: prev.rid, runAt: iso(prev.runAt), when: prev.mode, duplicate: true });
    // quote post: the app sends quoteUrl (editable or clearable in the post sheet); anything that isn't an X post link is refused
    const qRaw = String(b.quoteUrl ?? '').trim(), qUrl = qRaw ? quoteUrl(qRaw) : null;
    if (qRaw && !qUrl) return bad('the quote link must be an X post link');
    const when = await resolveWhen(db, b);
    if ('error' in when) return bad(when.error);
    const rid = await newRequest(db, 'post', item.id, { caption, media: item.media, num: item.num, title: item.title, ...(qUrl ? { quoteUrl: qUrl } : {}) }, when.runAt, { scheduleMode: when.mode, idempotencyKey: key });
    await setDecision(db, { itemId: item.id, status: when.mode === 'now' ? 'queued' : 'scheduled', caption, scheduleAt: when.mode === 'now' ? null : when.runAt, version: item.version, requestId: rid, updatedAt: t });
    return json({ ok: true, requestId: rid, runAt: iso(when.runAt), when: when.mode });
  }
  return bad('unknown action');
}

// ---- agent: upsert drafts ----
const ID = /^[\w.\-]{1,120}$/, KEY = /^[\w.\-/]{1,300}$/;
export type IncomingItem = {
  id: string; num?: number | null; batch?: string | number | null; title?: string; caption?: string; alts?: string[]; numbers?: string; source?: string;
  kind?: string; aspect?: number | null; media?: string | null; thumb?: string | null; version?: number; created?: string;
  handled?: 'pass' | 'posted' | null; tweetUrl?: string | null; quote?: Partial<Quote> | null;
};

function cleanItem(x: IncomingItem) {
  if (!x || !ID.test(String(x.id ?? ''))) return { error: `bad id ${JSON.stringify(x?.id)}` };
  for (const k of ['media', 'thumb'] as const) if (x[k] != null && (!KEY.test(String(x[k])) || String(x[k]).includes('..'))) return { error: `${x.id}: bad ${k} key` };
  const s = (v: unknown, n: number) => String(v ?? '').slice(0, n);
  const kind = x.kind === 'video' || x.kind === 'text' ? x.kind : x.media ? 'still' : 'text';
  const created = x.created ? new Date(x.created) : null;
  return {
    row: {
      num: Number.isFinite(Number(x.num)) && x.num != null ? Math.trunc(Number(x.num)) : null,
      batch: x.batch == null ? null : s(x.batch, 200), title: s(x.title, 300), caption: s(x.caption, 25000),
      alts: (Array.isArray(x.alts) ? x.alts : []).filter(a => typeof a === 'string' && a.trim()).map(a => a.slice(0, 25000)).slice(0, 12),
      numbers: s(x.numbers, 8000), source: s(x.source, 2000), kind,
      aspect: Number.isFinite(Number(x.aspect)) && Number(x.aspect) > 0 ? Number(x.aspect) : null,
      media: x.media ?? null, thumb: x.thumb ?? null, version: Math.trunc(Number(x.version) || 0),
      created: created && !isNaN(+created) ? created : now(),
    },
  };
}
function cleanQuote(q: Partial<Quote> | null | undefined): Quote | null {
  const url = q ? quoteUrl(q.url) : null;
  return url ? { url, handle: String(q!.handle ?? '').slice(0, 60), name: String(q!.name ?? '').slice(0, 120), text: String(q!.text ?? '').slice(0, 1200) } : null;
}

export async function upsertItems(db: DB, list: IncomingItem[]) {
  if (!Array.isArray(list)) return bad('items must be a list');
  if (list.length > 200) return bad('200 items per call at most');
  const t = now(); let added = 0, updated = 0;
  const cleaned: { x: IncomingItem; row: NonNullable<ReturnType<typeof cleanItem>['row']> }[] = [];
  for (const x of list) { const c = cleanItem(x); if (c.error || !c.row) return bad(c.error || 'bad item'); cleaned.push({ x, row: c.row }); }
  const keys = [...new Set(cleaned.flatMap(c => [c.row.media, c.row.thumb]).filter((k): k is string => !!k))];
  if (keys.length) {
    const have = new Set((await db.select({ key: media.key }).from(media).where(inArray(media.key, keys))).map(r => r.key));
    const missing = keys.filter(k => !have.has(k));
    if (missing.length) return bad(`media not uploaded yet: ${missing.slice(0, 5).join(', ')}`);
  }
  await db.transaction(async tx => {
    const ids = cleaned.map(c => c.x.id);
    const rows = ids.length ? await tx.select({ id: items.id, version: items.version, restoredAt: items.restoredAt, status: decisions.status })
      .from(items).leftJoin(decisions, eq(decisions.itemId, items.id)).where(inArray(items.id, ids)) : [];
    const have = Object.fromEntries(rows.map(r => [r.id, r]));
    for (const { x, row } of cleaned) {
      const h = have[x.id];
      const handled = x.handled === 'pass' || x.handled === 'posted' ? x.handled : null;
      const importDecision = () => tx.insert(decisions).values({ itemId: x.id, status: handled!, note: 'imported', tweetUrl: x.tweetUrl ?? null, version: row.version, updatedAt: t }).onConflictDoNothing();
      if (!h) {
        added++;
        await tx.insert(items).values({ id: x.id, ...row, updatedAt: t });
        if (handled) await importDecision();
      } else if (h.version !== row.version) {
        updated++;
        await tx.update(items).set({ ...row, updatedAt: t }).where(eq(items.id, x.id));
        // an edit was requested and a new version arrived: put it back in the feed
        if (h.status === 'edit') {
          await tx.update(items).set({ edited: true }).where(eq(items.id, x.id));
          await tx.update(requests).set({ status: 'done', result: sql`coalesce(${requests.result}, 'new version synced')`, updatedAt: t })
            .where(and(eq(requests.itemId, x.id), eq(requests.kind, 'edit'), notInArray(requests.status, ['done', 'failed', 'canceled'])));
          await tx.delete(decisions).where(and(eq(decisions.itemId, x.id), eq(decisions.status, 'edit')));
        }
      } else if (handled && !h.status && !(handled === 'pass' && h.restoredAt)) {
        await importDecision();
      }
      // quote: sent only for pieces whose meta has one ({url, handle, name, text}, or null to clear); written whatever the version
      if (x.quote !== undefined) await tx.update(items).set({ quote: cleanQuote(x.quote) }).where(eq(items.id, x.id));
    }
  });
  // Notify the owner's devices; never let push failure fail the upsert.
  if (added > 0) await notifyNewDrafts(db, added);
  return json({ ok: true, added, updated });
}

export async function heartbeat(db: DB, info: unknown) {
  await db.insert(kv).values({ k: 'agent', v: info ?? {}, at: now() }).onConflictDoUpdate({ target: kv.k, set: { v: info ?? {}, at: now() } });
  return json({ ok: true });
}

