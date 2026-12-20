// Threads: several pieces drafted, edited and posted as one X thread.
// threads.parts is the source of truth for order and text: [{itemId|null, text}]. A thread is independent of its pieces:
// they stay in the feed, a thread's post/skip writes no decisions for them, and a piece can sit in several threads.
// items.thread_id only points at the newest thread using the piece, for the card's tag.
import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type { DB } from '../db';
import { items, threads, type Thread, type ThreadPart } from '../db/schema';
import { now } from '../clock';
import { env } from '../env';
import { bad, json } from '../http';
import { xLength } from '../x/text';
import { resolveWhen } from '../schedule/service';
import { itemsById, newRequest, refKeys, threadOut } from './common';
import { requestAction } from './requests';

export const MAX_PARTS = 25;

export async function threadRow(db: DB, id: unknown) {
  const [t] = await db.select().from(threads).where(eq(threads.id, String(id ?? '')));
  return t ?? null;
}

/** Clean incoming parts. Any synced piece may be used, decided or not, in any number of threads. */
async function cleanParts(db: DB, raw: unknown): Promise<{ parts: ThreadPart[] } | { error: string }> {
  if (!Array.isArray(raw) || !raw.length) return { error: 'a thread needs at least one post' };
  if (raw.length > MAX_PARTS) return { error: `${MAX_PARTS} posts at most` };
  const byId = await itemsById(db, raw.map(p => (p && p.itemId ? String(p.itemId) : null))), seen = new Set<string>(), parts: ThreadPart[] = [], max = env.captionMax;
  for (const p of raw) {
    const itemId = p && p.itemId ? String(p.itemId) : null, text = String((p && p.text) ?? '').slice(0, 25001);
    if (xLength(text) > max) return { error: `a post is over ${max.toLocaleString('en-US')} characters` };
    if (itemId) {
      const i = byId[itemId]; if (!i) return { error: 'unknown piece ' + itemId };
      if (seen.has(itemId)) return { error: `#${i.num} is in the thread twice` };
      seen.add(itemId);
    }
    parts.push({ itemId, text });
  }
  return { parts };
}

async function writeParts(db: DB, t: Thread, parts: ThreadPart[], title?: string | null) {
  const at = now(), old = (t.parts || []).map(p => p.itemId).filter((x): x is string => !!x), keep = new Set(parts.map(p => p.itemId).filter((x): x is string => !!x));
  await db.transaction(async tx => {
    await tx.update(threads).set({ parts, ...(title ? { title } : {}), version: t.version + 1, updatedAt: at }).where(eq(threads.id, t.id));
    const drop = old.filter(id => !keep.has(id));
    if (drop.length) await tx.update(items).set({ threadId: null }).where(and(inArray(items.id, drop), eq(items.threadId, t.id)));
    if (keep.size) await tx.update(items).set({ threadId: t.id }).where(inArray(items.id, [...keep]));
  });
}

const cleanTitle = (v: unknown) => (v ? String(v).slice(0, 200) : null);

export async function threadAction(db: DB, b: Record<string, any>): Promise<Response> {
  if (b.action === 'make') {
    // The pieces you picked, in the order given, each with its own caption as the starting text.
    const ids = [...new Set((Array.isArray(b.itemIds) && b.itemIds.length ? b.itemIds : [b.itemId]).map(String).filter(Boolean))].slice(0, MAX_PARTS) as string[];
    if (!ids.length) return bad('pick at least one piece');
    const byId = await itemsById(db, ids), miss = ids.find(id => !byId[id]);
    if (miss) return bad('unknown piece ' + miss);
    const first = byId[ids[0]], id = randomUUID(), at = now(), parts = ids.map(i => ({ itemId: i, text: byId[i].caption || '' }));
    const title = String(b.title || first.batch || 'Thread').slice(0, 200);
    await db.transaction(async tx => {
      await tx.insert(threads).values({ id, title, batch: first.batch ?? null, parts, status: 'draft', createdAt: at, updatedAt: at });
      await tx.update(items).set({ threadId: id }).where(inArray(items.id, ids));
    });
    return json({ ok: true, thread: await threadOut(db, (await threadRow(db, id))!) });
  }
  const t = await threadRow(db, b.id);
  if (!t) return bad('unknown thread', 404);
  const at = now();
  if (b.action === 'undoskip') {
    if (t.status !== 'skipped') return bad('thread is not skipped', 409);
    await db.update(threads).set({ status: 'draft', updatedAt: at }).where(eq(threads.id, t.id));
    return json({ ok: true });
  }
  if (b.action === 'undopost') {
    if (!t.requestId) return bad('nothing to undo', 409);
    return requestAction(db, { id: t.requestId, action: 'cancel' });
  }
  if (t.status !== 'draft') return bad(`thread is already ${t.status}`, 409);
  if (b.action === 'save') {
    const c = await cleanParts(db, b.parts); if ('error' in c) return bad(c.error);
    await writeParts(db, t, c.parts, cleanTitle(b.title));
    return json({ ok: true, thread: await threadOut(db, (await threadRow(db, t.id))!) });
  }
  if (b.action === 'defer') {
    const d = b.undo && b.prev ? new Date(b.prev) : null, val = b.undo ? (d && !isNaN(+d) ? d : null) : at;
    await db.update(threads).set({ deferredAt: val, updatedAt: at }).where(eq(threads.id, t.id));
    return json({ ok: true, deferred: val ? val.toISOString() : null });
  }
  if (b.action === 'split') {
    const ids = (t.parts || []).map(p => p.itemId).filter((x): x is string => !!x);
    await db.transaction(async tx => {
      if (ids.length) await tx.update(items).set({ threadId: null }).where(and(inArray(items.id, ids), eq(items.threadId, t.id)));
      await tx.update(threads).set({ status: 'split', updatedAt: at }).where(eq(threads.id, t.id));
    });
    return json({ ok: true });
  }
  if (b.action === 'skip') {
    await db.update(threads).set({ status: 'skipped', updatedAt: at }).where(eq(threads.id, t.id)); // the pieces keep their own cards
    return json({ ok: true });
  }
  if (b.action === 'edit') {
    const images = refKeys(b.images), note = String(b.note ?? '').trim().slice(0, 4000) || (images.length ? '(see the reference images)' : '');
    if (!note) return bad('describe the edit');
    const rid = await newRequest(db, 'edit', null, { thread: t.id, title: t.title, text: note, ...(images.length ? { images } : {}) });
    return json({ ok: true, requestId: rid, relay: true });
  }
  if (b.action === 'post') {
    const c = await cleanParts(db, b.parts || t.parts); if ('error' in c) return bad(c.error);
    if (c.parts.some(p => !p.text.trim() && !p.itemId)) return bad('a text post is empty');
    if (!c.parts[0].text.trim()) return bad('the first post needs text');
    const when = await resolveWhen(db, b);
    if ('error' in when) return bad(when.error);
    await writeParts(db, t, c.parts, cleanTitle(b.title));
    const byId = await itemsById(db, c.parts.map(p => p.itemId));
    const payloadParts = c.parts.map(p => ({ itemId: p.itemId, num: p.itemId ? byId[p.itemId].num : null, text: p.text.trim() }));
    const rid = await newRequest(db, 'thread', null, { threadId: t.id, title: t.title, parts: payloadParts, caption: payloadParts[0].text }, when.runAt, { scheduleMode: when.mode });
    // No decisions for the pieces: posting a thread leaves each piece's own card in the feed.
    await db.update(threads).set({ status: 'queued', requestId: rid, updatedAt: at }).where(eq(threads.id, t.id));
    return json({ ok: true, requestId: rid, runAt: when.runAt.toISOString(), when: when.mode });
  }
  return bad('unknown action');
}

/** Agent: create or replace a drafted thread. Parts name pieces by number. Pieces not yet synced are returned as `skipped`. */
export async function agentThread(db: DB, b: Record<string, any>) {
  const id = String(b.id ?? '').trim();
  if (!/^[\w.\-]{1,80}$/.test(id)) return bad('bad thread id');
  const at = now(), want: any[] = Array.isArray(b.parts) ? b.parts : [];
  const nums = want.map(p => p?.num).filter(n => n != null).map(Number).filter(Number.isFinite);
  const byNum: Record<number, { id: string; num: number | null }> = {};
  if (nums.length) for (const r of await db.select({ id: items.id, num: items.num }).from(items).where(inArray(items.num, nums))) byNum[r.num!] = r;
  const skipped: { num: number; why: string }[] = [], raw: { itemId: string | null; text: string }[] = [];
  for (const p of want) {
    if (p?.num == null) { raw.push({ itemId: null, text: p?.text }); continue; }
    const i = byNum[Number(p.num)];
    if (!i) { skipped.push({ num: p.num, why: 'not in the feed yet' }); continue; }
    raw.push({ itemId: i.id, text: p.text });
  }
  let t = await threadRow(db, id);
  if (t && t.status !== 'draft') return bad(`thread is already ${t.status}`, 409);
  if (!t && !raw.length) return bad('a thread needs at least one post'); // no empty ghost card when nothing is published yet
  const c = await cleanParts(db, raw); if ('error' in c) return bad(c.error);
  if (!t) {
    await db.insert(threads).values({ id, title: cleanTitle(b.title) || 'Thread', batch: b.batch == null ? null : String(b.batch).slice(0, 200), parts: [], status: 'draft', createdAt: at, updatedAt: at });
    t = (await threadRow(db, id))!;
  }
  await writeParts(db, t, c.parts, cleanTitle(b.title));
  return json({ ok: true, id, skipped, thread: await threadOut(db, (await threadRow(db, id))!) });
}

/** Agent: split a drafted thread back into separate cards. Each piece keeps the text it had in the thread. */
export async function agentThreadSplit(db: DB, b: Record<string, any>) {
  const t = await threadRow(db, b.id);
  if (!t) return bad('unknown thread', 404);
  if (t.status !== 'draft') return bad(`thread is already ${t.status}`, 409);
  for (const p of (t.parts || []).filter(p => p.itemId && String(p.text || '').trim())) await db.update(items).set({ caption: p.text.trim() }).where(eq(items.id, p.itemId!));
  return threadAction(db, { id: t.id, action: 'split' });
}
