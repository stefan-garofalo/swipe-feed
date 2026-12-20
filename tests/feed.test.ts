import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { DB } from '@/lib/db';
import { media, requests } from '@/lib/db/schema';
import { clock, nowMs } from '@/lib/clock';
import { decide, defer, feed, pulse, restore, skipped, upsertItems } from '@/lib/feed/items';
import { agentClaim, agentPending, agentStatus, reorder, saveSettings } from '@/lib/feed/requests';
import { agentThread, agentThreadSplit, threadAction } from '@/lib/feed/threads';
import { nextAutoSlot } from '@/lib/schedule/service';
import { makeSession, verifySession, safeEqual } from '@/lib/auth';
import { body, rome, testDb } from './helpers';

let db: DB;
const item = async (id: string) => (await feed(db)).find(i => i.id === id) as any;
const ids = async () => (await feed(db)).map(i => i.id);
async function addMedia(...keys: string[]) {
  for (const key of keys) await db.insert(media).values({ key, url: 'https://blob.example/' + key, contentType: 'image/png', size: 1, createdAt: new Date(nowMs()) });
}
const piece = (n: number, extra = {}) => ({ id: `p${n}`, num: n, batch: 'b1', title: `Piece ${n}`, caption: `Caption ${n}`, kind: 'still', aspect: 1, media: `m/p${n}.png`, version: 1, created: new Date(rome('2026-12-21', '09:00') + n * 60_000).toISOString(), ...extra });

beforeEach(async () => {
  clock.set(rome('2026-12-21', '10:00'));
  db = await testDb();
  await addMedia('m/p1.png', 'm/p2.png', 'm/p3.png');
  expect((await upsertItems(db, [piece(1), piece(2), piece(3)])).status).toBe(200);
});
afterEach(() => clock.reset());

describe('drafts from the agent', () => {
  it('refuses drafts whose media was not uploaded', async () => {
    const r = await body(await upsertItems(db, [piece(4, { media: 'm/nope.png' })]));
    expect(r.status).toBe(400); expect(r.error).toMatch(/not uploaded/);
  });
  it('accepts drafts with an empty caption and concept notes, or no media at all', async () => {
    const r = await body(await upsertItems(db, [{ id: 'idea', num: 9, caption: '', numbers: 'Effect Cluster: before/after diagram', source: 'my notes', alts: ['Option A', 'Option B'], version: 1 }]));
    expect(r.added).toBe(1);
    const it = (await item('idea'));
    expect(it).toMatchObject({ caption: '', kind: 'text', media: null, alts: ['Option A', 'Option B'], numbers: 'Effect Cluster: before/after diagram' });
  });
  it('newest first; media goes through the authenticated route', async () => {
    expect(await ids()).toEqual(['p3', 'p2', 'p1']);
    expect((await feed(db))[0]).toMatchObject({ media: '/api/media/m/p3.png', thumb: '/api/media/m/p3.png' });
  });
  it('a new version after an edit request returns the card tagged Updated and closes the request', async () => {
    const e = await body(await decide(db, { id: 'p1', action: 'edit', note: 'lighter background' }));
    expect(await ids()).not.toContain('p1');
    await upsertItems(db, [piece(1, { version: 2, caption: 'New' })]);
    const it = (await item('p1'));
    expect(it.edited).toBe(true); expect(it.caption).toBe('New');
    const [r] = await db.select().from(requests).where(eq(requests.id, e.requestId));
    expect(r.status).toBe('done');
  });
  it('sets and clears a quote', async () => {
    await upsertItems(db, [piece(1, { quote: { url: 'https://twitter.com/EffectTS_/status/5?s=1', handle: 'EffectTS_', name: 'Effect', text: 'hi' } })]);
    expect((await item('p1')).quote).toEqual({ url: 'https://x.com/EffectTS_/status/5', handle: 'EffectTS_', name: 'Effect', text: 'hi' });
    await upsertItems(db, [piece(1, { quote: null })]);
    expect((await item('p1')).quote).toBeNull();
  });
});

describe('swipes', () => {
  it('skip, list skipped, restore to the top', async () => {
    await decide(db, { id: 'p2', action: 'pass' });
    expect(await ids()).toEqual(['p3', 'p1']);
    const s = await body(await skipped(db, new URL('http://x/api/skipped')));
    expect(s.total).toBe(1); expect(s.items[0].id).toBe('p2');
    expect((await restore(db, { id: 'p2' })).status).toBe(200);
    expect(await ids()).toEqual(['p2', 'p3', 'p1']);
    expect((await restore(db, { id: 'p2' })).status).toBe(409);
  });
  it('a restored skip is not re-imported by the agent', async () => {
    await upsertItems(db, [piece(5, { handled: 'pass' })].map(p => ({ ...p, media: 'm/p1.png' })));
    expect(await ids()).not.toContain('p5');
    await restore(db, { id: 'p5' });
    await upsertItems(db, [{ ...piece(5, { handled: 'pass' }), media: 'm/p1.png' }]);
    expect(await ids()).toContain('p5');
  });
  it('Later sends a card to the back and undo puts it back', async () => {
    const d = await body(await defer(db, { id: 'p3' }));
    expect(await ids()).toEqual(['p2', 'p1', 'p3']);
    await defer(db, { id: 'p3', undo: true, prev: null });
    expect(await ids()).toEqual(['p3', 'p2', 'p1']);
    expect(d.deferred).toBeTruthy();
  });
  it('undo of a skip brings the card back', async () => {
    await decide(db, { id: 'p1', action: 'pass' });
    await decide(db, { id: 'p1', action: 'undo' });
    expect(await ids()).toContain('p1');
  });
  it('captions over CAPTION_MAX are refused, counted the way X counts', async () => {
    const r = await body(await decide(db, { id: 'p1', action: 'post', caption: '🚀'.repeat(141), when: 'now' }));
    expect(r.status).toBe(400); expect(r.error).toMatch(/over 280/);
  });
  it('the pulse signature changes when the feed does', async () => {
    const a = (await pulse(db)).feed;
    await decide(db, { id: 'p1', action: 'pass' });
    expect((await pulse(db)).feed).not.toBe(a);
  });
});

describe('scheduling', () => {
  it('reorder swaps the waiting times', async () => {
    const a = await body(await decide(db, { id: 'p1', action: 'post', caption: 'a', when: 'auto' }));
    const b = await body(await decide(db, { id: 'p2', action: 'post', caption: 'b', when: 'auto' }));
    const r = await body(await reorder(db, { ids: [b.requestId, a.requestId] }));
    expect(r.order).toEqual([{ id: b.requestId, runAt: a.runAt }, { id: a.requestId, runAt: b.runAt }]);
  });
  it('the spacing set in the app changes the next slot', async () => {
    await decide(db, { id: 'p1', action: 'post', caption: 'a', when: 'auto' }); // 15:00
    expect((await nextAutoSlot(db)).toISOString()).toBe(new Date(rome('2026-12-21', '17:30')).toISOString());
    expect((await saveSettings(db, { spacingMin: 120 })).status).toBe(200);
    expect((await nextAutoSlot(db)).toISOString()).toBe(new Date(rome('2026-12-21', '17:00')).toISOString());
    expect((await saveSettings(db, { spacingMin: 5 })).status).toBe(400);
  });
  it('bulk approving 6 posts fills hot-hours slots across days (Europe/Rome, 150 min)', async () => {
    await addMedia(...[4, 5, 6].map(n => `m/p${n}.png`));
    await upsertItems(db, [4, 5, 6].map(n => piece(n)));
    // Morning: first two land today 15:00 and 17:30, then roll to the next days.
    clock.set(rome('2026-12-21', '10:00'));
    const times: string[] = [];
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) {
      const r = await body(await decide(db, { id, action: 'post', caption: `cap ${id}`, when: 'auto' }));
      expect(r.ok).toBe(true);
      times.push(r.runAt);
    }
    expect(times).toEqual([
      new Date(rome('2026-12-21', '15:00')).toISOString(),
      new Date(rome('2026-12-21', '17:30')).toISOString(),
      new Date(rome('2026-12-22', '15:00')).toISOString(),
      new Date(rome('2026-12-22', '17:30')).toISOString(),
      new Date(rome('2026-12-23', '15:00')).toISOString(),
      new Date(rome('2026-12-23', '17:30')).toISOString(),
    ]);
    // Each decision stores the scheduled time for the Activity UI.
    const rows = await db.select().from(requests).where(eq(requests.kind, 'post'));
    expect(rows.every(r => r.scheduleMode === 'auto' && r.status === 'queued')).toBe(true);
    expect(rows.map(r => r.runAt!.toISOString()).sort()).toEqual([...times].sort());
  });
  it('bulk approve after 19:00 Rome starts tomorrow; respects an already-scheduled post', async () => {
    await addMedia('m/p4.png', 'm/p5.png', 'm/p6.png', 'm/p7.png');
    await upsertItems(db, [4, 5, 6, 7].map(n => piece(n)));
    // Seed an existing auto post tomorrow at 15:00.
    clock.set(rome('2026-12-21', '10:00'));
    const seeded = await body(await decide(db, { id: 'p1', action: 'post', caption: 'seed', when: 'auto' }));
    expect(seeded.runAt).toBe(new Date(rome('2026-12-21', '15:00')).toISOString());
    // Past today's window: new approvals must not land tonight.
    clock.set(rome('2026-12-21', '20:00'));
    const times: string[] = [];
    for (const id of ['p2', 'p3', 'p4', 'p5', 'p6', 'p7']) {
      times.push((await body(await decide(db, { id, action: 'post', caption: `cap ${id}`, when: 'auto' }))).runAt);
    }
    // Today 15:00 is taken by the seed; next free after 20:00 is tomorrow 17:30 (15:00 of tomorrow is free... wait)
    // occupied: today 15:00. after=20:00+hold → clamp to tomorrow 15:00. Spacing from today 15:00 is fine (24h).
    // So: 22 15:00, 22 17:30, 23 15:00, 23 17:30, 24 15:00, 24 17:30
    expect(times).toEqual([
      new Date(rome('2026-12-22', '15:00')).toISOString(),
      new Date(rome('2026-12-22', '17:30')).toISOString(),
      new Date(rome('2026-12-23', '15:00')).toISOString(),
      new Date(rome('2026-12-23', '17:30')).toISOString(),
      new Date(rome('2026-12-24', '15:00')).toISOString(),
      new Date(rome('2026-12-24', '17:30')).toISOString(),
    ]);
  });
  it('bulk approve mid-window fills remaining today then rolls over', async () => {
    await addMedia('m/p4.png', 'm/p5.png', 'm/p6.png');
    await upsertItems(db, [4, 5, 6].map(n => piece(n)));
    clock.set(rome('2026-12-21', '16:02')); // inside window → first slot rounds to 16:05
    const times: string[] = [];
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) {
      times.push((await body(await decide(db, { id, action: 'post', caption: `cap ${id}`, when: 'auto' }))).runAt);
    }
    // 16:05; +150m = 18:35 (in window); +150m = 21:05 → next day 15:00, then 17:30, 15:00, 17:30
    expect(times).toEqual([
      new Date(rome('2026-12-21', '16:05')).toISOString(),
      new Date(rome('2026-12-21', '18:35')).toISOString(),
      new Date(rome('2026-12-22', '15:00')).toISOString(),
      new Date(rome('2026-12-22', '17:30')).toISOString(),
      new Date(rome('2026-12-23', '15:00')).toISOString(),
      new Date(rome('2026-12-23', '17:30')).toISOString(),
    ]);
  });
});

describe('edit and batch requests for the agent', () => {
  it('pending, claim and ack', async () => {
    const e = await body(await decide(db, { id: 'p1', action: 'edit', note: 'shorter title', images: ['refs/2026-12-21/a.jpg', 'javascript:x'] }));
    const p = await body(await agentPending(db));
    expect(p.requests).toHaveLength(1);
    expect(p.requests[0].payload).toEqual({ piece: 1, title: 'Piece 1', text: 'shorter title', images: ['refs/2026-12-21/a.jpg'] });
    expect((await body(await agentClaim(db, { id: e.requestId }))).ok).toBe(true);
    expect((await body(await agentClaim(db, { id: e.requestId }))).ok).toBe(false);
    expect((await agentStatus(db, { id: e.requestId, status: 'done', result: 'reworked' })).status).toBe(200);
  });
  it('the agent cannot report on posts', async () => {
    const r = await body(await decide(db, { id: 'p1', action: 'post', caption: 'x', when: 'now' }));
    expect((await agentStatus(db, { id: r.requestId, status: 'posted' })).status).toBe(409);
  });
});

describe('threads', () => {
  it('make, save, defer, skip and undo', async () => {
    const m = await body(await threadAction(db, { action: 'make', itemIds: ['p1', 'p2'] }));
    expect(m.thread.parts.map((p: any) => p.text)).toEqual(['Caption 1', 'Caption 2']);
    expect(await ids()).toEqual(['thread:' + m.thread.threadId, 'p3', 'p2', 'p1']);
    expect((await item('p1'))).toMatchObject({ inThread: 'draft' });
    const s = await body(await threadAction(db, { id: m.thread.threadId, action: 'save', parts: [{ itemId: 'p2', text: 'B' }, { itemId: null, text: 'T' }] }));
    expect(s.thread.parts.map((p: any) => [p.itemId, p.text])).toEqual([['p2', 'B'], [null, 'T']]);
    expect((await body(await threadAction(db, { id: m.thread.threadId, action: 'save', parts: [{ itemId: 'p2', text: 'B' }, { itemId: 'p2', text: 'B' }] }))).error).toMatch(/twice/);
    await threadAction(db, { id: m.thread.threadId, action: 'skip' });
    expect(await ids()).toEqual(['p3', 'p2', 'p1']);
    await threadAction(db, { id: m.thread.threadId, action: 'undoskip' });
    expect((await ids())[0]).toBe('thread:' + m.thread.threadId);
  });
  it('the agent drafts a thread by piece numbers and splits it back', async () => {
    const r = await body(await agentThread(db, { id: 'launch', title: 'Launch', parts: [{ num: 1, text: 'one' }, { text: 'two' }, { num: 77, text: 'missing' }] }));
    expect(r.skipped).toEqual([{ num: 77, why: 'not in the feed yet' }]);
    expect(r.thread.parts.map((p: any) => p.text)).toEqual(['one', 'two']);
    await agentThreadSplit(db, { id: 'launch' });
    expect((await item('p1')).caption).toBe('one');
    expect(await ids()).not.toContain('thread:launch');
  });
});

describe('owner session', () => {
  it('signs, verifies and expires', () => {
    process.env.SESSION_SECRET = 'x'.repeat(40);
    const s = makeSession(1000);
    expect(verifySession(s.value, 2000)).toBe(true);
    expect(verifySession(s.value, 1000 + 31 * 86400e3)).toBe(false);
    expect(verifySession(s.value.replace(/.$/, c => (c === 'A' ? 'B' : 'A')), 2000)).toBe(false);
    expect(verifySession('owner.99999999999999.abc', 2000)).toBe(false);
    expect(safeEqual('a', 'a')).toBe(true); expect(safeEqual('a', 'ab')).toBe(false);
  });
});
