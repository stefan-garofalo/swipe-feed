import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { DB } from '@/lib/db';
import { decisions, items, media, requests, threads, xPosts } from '@/lib/db/schema';
import { clock, nowMs } from '@/lib/clock';
import { decide, feed, upsertItems } from '@/lib/feed/items';
import { requestAction } from '@/lib/feed/requests';
import { threadAction } from '@/lib/feed/threads';
import { publishDue, sweepStale, type PublishDeps } from '@/lib/publish/publisher';
import { createDryRunClient, XApiError, type CreateTweet, type XApi } from '@/lib/x/client';
import { body, rome, testDb } from './helpers';

type FakeX = XApi & { posts: CreateTweet[]; uploads: string[]; fail: unknown[]; failUpload: unknown[]; delayMs: number; onPost?: () => Promise<void> | void };
function fakeX(): FakeX {
  let n = 0;
  const x: FakeX = {
    dryRun: false, posts: [], uploads: [], fail: [], failUpload: [], delayMs: 0,
    async uploadMedia(_d, ct) { const e = x.failUpload.shift(); if (e) throw e; x.uploads.push(ct); return 'media' + ++n; },
    async waitMedia() { return true; },
    async createTweet(t) {
      if (x.delayMs) await new Promise(r => setTimeout(r, x.delayMs));
      await x.onPost?.();
      const e = x.fail.shift(); if (e) throw e;
      x.posts.push(t); return { id: String(9000 + x.posts.length), text: t.text };
    },
  };
  return x;
}

let db: DB, x: FakeX, deps: PublishDeps;
const readMedia = async (key: string) => ({ data: new Uint8Array([1, 2, 3]), contentType: key.endsWith('.mp4') ? 'video/mp4' : 'image/png' });

async function seed(n = 3) {
  const t = new Date(nowMs());
  for (let i = 1; i <= n; i++) await db.insert(media).values({ key: `m/p${i}.png`, url: `https://blob.example/m/p${i}.png`, contentType: 'image/png', size: 3, createdAt: t });
  const r = await upsertItems(db, Array.from({ length: n }, (_, k) => ({ id: `p${k + 1}`, num: k + 1, batch: 'b1', title: `Piece ${k + 1}`, caption: `Caption ${k + 1}`, alts: [`Alt ${k + 1}`], kind: 'still', aspect: 1, media: `m/p${k + 1}.png`, version: 1 })));
  expect(r.status).toBe(200);
}
const req = async (id: string) => (await db.select().from(requests).where(eq(requests.id, id)))[0];
const post = async (id: string, extra: Record<string, unknown> = {}) => body(await decide(db, { id, action: 'post', caption: `Caption for ${id}`, when: 'now', ...extra }));
const due = () => clock.advance(31_000);

beforeEach(async () => {
  clock.set(rome('2026-12-21', '15:10'));
  db = await testDb(); x = fakeX();
  deps = { db, x, readMedia, handle: 'stefangarofalo' };
  await seed();
});
afterEach(() => clock.reset());

describe('posting', () => {
  it('Post now waits out the undo hold, then posts once with its media and records the link', async () => {
    const r = await post('p1');
    expect(r.when).toBe('now');
    expect(await publishDue(deps)).toEqual([]); // still inside the 30 s hold
    due();
    expect(await publishDue(deps)).toEqual([{ id: r.requestId, outcome: 'posted' }]);
    expect(x.posts).toEqual([{ text: 'Caption for p1', mediaIds: ['media1'], quoteTweetId: null }]);
    const q = await req(r.requestId);
    expect(q.status).toBe('posted'); expect(q.xTweetId).toBe('9001'); expect(q.xMediaIds).toEqual(['media1']); expect(q.postedAt).toBeTruthy();
    const [d] = await db.select().from(decisions).where(eq(decisions.itemId, 'p1'));
    expect(d.status).toBe('posted'); expect(d.tweetUrl).toBe('https://x.com/stefangarofalo/status/9001');
    expect(await publishDue(deps)).toEqual([]); // nothing left
  });

  it('a quote post sends quote_tweet_id from the link', async () => {
    await post('p1', { quoteUrl: 'https://x.com/EffectTS_/status/1868000000000000001' });
    due(); await publishDue(deps);
    expect(x.posts[0].quoteTweetId).toBe('1868000000000000001');
  });

  it('two overlapping cron runs send it once', async () => {
    await post('p1'); due();
    x.delayMs = 30;
    const [a, b] = await Promise.all([publishDue(deps), publishDue(deps)]);
    expect([...a, ...b].filter(o => o.outcome === 'posted')).toHaveLength(1);
    expect(x.posts).toHaveLength(1);
  });

  it('a retried POST from the phone (same key or same caption) does not queue a second post', async () => {
    const a = await post('p1', { key: 'abcdefgh-1234' });
    const b = await post('p1', { key: 'abcdefgh-1234' });
    expect(b.duplicate).toBe(true); expect(b.requestId).toBe(a.requestId);
    const c = await post('p1');
    expect(c.duplicate).toBe(true);
    expect((await db.select().from(requests)).length).toBe(1);
  });

  it('Undo before the API call cancels it and keeps your caption on the draft', async () => {
    const r = await post('p1', { caption: 'My own words' });
    expect((await requestAction(db, { id: r.requestId, action: 'cancel' })).status).toBe(200);
    due(); await publishDue(deps);
    expect(x.posts).toHaveLength(0);
    expect((await req(r.requestId)).status).toBe('canceled');
    const [it] = await db.select().from(items).where(eq(items.id, 'p1'));
    expect(it.caption).toBe('My own words');
    expect((await feed(db)).some(i => i.id === 'p1')).toBe(true);
  });

  it('Undo while media uploads stops it at the commit point; Undo during the API call is refused', async () => {
    const r = await post('p1'); due();
    // cancel lands after the claim, before the commit
    x.fail = [];
    const orig = x.uploadMedia;
    x.uploadMedia = async (d, ct) => { await requestAction(db, { id: r.requestId, action: 'cancel' }); return orig(d, ct); };
    expect((await publishDue(deps))[0].outcome).toBe('canceled');
    expect(x.posts).toHaveLength(0);

    const r2 = await post('p2'); due();
    let refused: number | null = null;
    x.onPost = async () => { refused = (await requestAction(db, { id: r2.requestId, action: 'cancel' })).status; };
    await publishDue(deps);
    expect(refused).toBe(409);
    expect((await req(r2.requestId)).status).toBe('posted');
  });

  it('an unknown outcome is never retried by the cron; your Retry sends it', async () => {
    const r = await post('p1'); due();
    x.fail = [new XApiError('X API POST /2/tweets: socket hang up', 'unknown')];
    await publishDue(deps);
    let q = await req(r.requestId);
    expect(q.status).toBe('failed'); expect(q.result).toMatch(/Check X before retrying/);
    clock.advance(3 * 3600e3); await publishDue(deps);
    expect(x.posts).toHaveLength(0);
    const [led] = await db.select().from(xPosts);
    expect(led.status).toBe('unknown');
    // a different request with the same caption is blocked too
    const again = await post('p2', { caption: 'Caption for p1' }); clock.advance(31_000); await publishDue(deps);
    expect((await req(again.requestId)).result).toMatch(/may already be on X/);
    expect((await requestAction(db, { id: r.requestId, action: 'retry' })).status).toBe(200);
    await publishDue(deps);
    q = await req(r.requestId);
    expect(q.status).toBe('posted'); expect(x.posts).toHaveLength(1);
  });

  it('transient errors before anything was sent retry with backoff; X refusing the post fails it', async () => {
    const r = await post('p1'); due();
    x.failUpload = [new XApiError('X API POST /2/media/upload/initialize: ECONNRESET', 'definite')];
    expect((await publishDue(deps))[0].outcome).toBe('retry');
    let q = await req(r.requestId);
    expect(q.status).toBe('queued'); expect(q.result).toMatch(/retrying at/);
    expect(q.runAt!.getTime() - nowMs()).toBe(2 * 60_000);
    clock.advance(2 * 60_000 + 1);
    x.fail = [new XApiError('X API 403: You are not allowed to create a Tweet with duplicate content.', 'definite', 403)];
    expect((await publishDue(deps))[0].outcome).toBe('failed');
    q = await req(r.requestId);
    expect(q.result).toMatch(/duplicate content/);
    expect(await db.select().from(xPosts)).toHaveLength(0); // X refused it: no ledger entry blocks a fixed retry
  });

  it('a rate limit waits until X says it resets', async () => {
    const r = await post('p1'); due();
    const reset = nowMs() + 7 * 60_000;
    x.fail = [new XApiError('X rate limit', 'rate_limited', 429, reset)];
    await publishDue(deps);
    expect((await req(r.requestId)).runAt!.getTime()).toBe(reset);
  });

  it('the same caption from another request in 14 days is recorded, not posted again', async () => {
    await post('p1'); due(); await publishDue(deps);
    const b = await post('p2', { caption: 'Caption  for P1 ' }); clock.advance(31_000); await publishDue(deps);
    const q = await req(b.requestId);
    expect(q.status).toBe('posted'); expect(q.result).toMatch(/already posted/); expect(x.posts).toHaveLength(1);
  });

  it('a run that died mid-call is failed for you to check; one that died before is retried', async () => {
    const a = await post('p1'); const b = await post('p2', { caption: 'other' }); due();
    // simulate: a claimed and committed (pending ledger), b only claimed, then the function was killed
    const t = new Date(nowMs());
    await db.update(requests).set({ status: 'posting', lockToken: 'dead', claimedAt: t }).where(eq(requests.id, a.requestId));
    await db.insert(xPosts).values({ id: 'x1', requestId: a.requestId, partIndex: 0, captionHash: 'h', status: 'pending', createdAt: t, updatedAt: t });
    await db.update(requests).set({ status: 'claimed', lockToken: 'dead', claimedAt: t }).where(eq(requests.id, b.requestId));
    clock.advance(11 * 60_000);
    expect(await sweepStale(deps)).toBe(2);
    expect((await req(a.requestId)).status).toBe('failed');
    expect((await req(b.requestId)).status).toBe('queued');
    await publishDue(deps);
    expect(x.posts.map(p => p.text)).toEqual(['other']);
  });

  it('dry run goes all the way through without links, and never blocks the real post', async () => {
    const dry = { ...deps, x: createDryRunClient() };
    const r = await post('p1'); due(); await publishDue(dry);
    const q = await req(r.requestId);
    expect(q.status).toBe('posted'); expect(q.result).toMatch(/Dry run/); expect(q.xTweetId).toMatch(/^dry-/);
    const [d] = await db.select().from(decisions).where(eq(decisions.itemId, 'p1'));
    expect(d.tweetUrl).toBeNull();
    const real = await post('p2', { caption: 'Caption for p1' }); clock.advance(31_000); await publishDue(deps);
    expect(x.posts).toHaveLength(1); expect((await req(real.requestId)).result).toBe('posted');
  });
});

describe('hot hours', () => {
  it('Schedule picks the next free slot inside 15:00-19:00 Rome, 150 minutes apart', async () => {
    clock.set(rome('2026-12-21', '11:00'));
    const a = await post('p1', { when: 'auto' }), b = await post('p2', { when: 'auto', caption: 'two' }), c = await post('p3', { when: 'auto', caption: 'three' });
    expect([a.runAt, b.runAt, c.runAt]).toEqual([rome('2026-12-21', '15:00'), rome('2026-12-21', '17:30'), rome('2026-12-22', '15:00')].map(t => new Date(t).toISOString()));
    const [d] = await db.select().from(decisions).where(eq(decisions.itemId, 'p1'));
    expect(d.status).toBe('scheduled');
  });

  it('an auto post moves on if something went out too recently', async () => {
    clock.set(rome('2026-12-21', '14:00'));
    const a = await post('p1', { when: 'auto' }); // 15:00
    clock.set(rome('2026-12-21', '14:40'));
    await post('p2', { when: 'now', caption: 'right now' });
    clock.advance(31_000); await publishDue(deps); // the "now" post goes out at 14:40
    clock.set(rome('2026-12-21', '15:00')); await publishDue(deps);
    const q = await req(a.requestId);
    expect(q.status).toBe('queued'); expect(q.result).toMatch(/Moved to the next hot-hours slot/);
    expect(q.runAt!.toISOString()).toBe(new Date(rome('2026-12-21', '17:15')).toISOString());
    expect(x.posts).toHaveLength(1);
  });

  it('an auto post found long after its slot at night waits for tomorrow', async () => {
    clock.set(rome('2026-12-21', '14:00'));
    const a = await post('p1', { when: 'auto' });
    clock.set(rome('2026-12-21', '22:00')); await publishDue(deps);
    expect((await req(a.requestId)).runAt!.toISOString()).toBe(new Date(rome('2026-12-22', '15:00')).toISOString());
    expect(x.posts).toHaveLength(0);
  });

  it('a picked time is used as is', async () => {
    const r = await post('p1', { when: 'at', scheduleAt: '2026-12-25T21:30:00+01:00' });
    expect(r.runAt).toBe('2026-12-25T20:30:00.000Z');
  });
});

describe('threads', () => {
  async function makeThread() {
    const m = await body(await threadAction(db, { action: 'make', itemIds: ['p1', 'p2'] }));
    const parts = [{ itemId: 'p1', text: 'one' }, { itemId: null, text: 'two (text only)' }, { itemId: 'p2', text: 'three' }];
    const p = await body(await threadAction(db, { id: m.thread.threadId, action: 'post', parts, when: 'now' }));
    return { tid: m.thread.threadId as string, rid: p.requestId as string };
  }

  it('posts each part as a reply to the one before', async () => {
    const { tid, rid } = await makeThread(); due();
    expect((await publishDue(deps))[0].outcome).toBe('posted');
    expect(x.posts).toEqual([
      { text: 'one', mediaIds: ['media1'], inReplyTo: null },
      { text: 'two (text only)', mediaIds: [], inReplyTo: '9001' },
      { text: 'three', mediaIds: ['media2'], inReplyTo: '9002' },
    ]);
    const [t] = await db.select().from(threads).where(eq(threads.id, tid));
    expect(t.status).toBe('posted'); expect(t.url).toBe('https://x.com/stefangarofalo/status/9001');
    expect(t.parts.map(p => p.tweetId)).toEqual(['9001', '9002', '9003']);
    expect((await req(rid)).xTweetId).toBe('9001');
    // the pieces keep their own cards
    expect((await feed(db)).filter(i => !('thread' in i)).map(i => i.id).sort()).toEqual(['p1', 'p2', 'p3']);
  });

  it('a failure mid-thread resumes at the next part without reposting', async () => {
    const { rid } = await makeThread(); due();
    // fail the second upload (part 3's media); parts 1 and 2 go out first
    let uploads = 0; const orig = x.uploadMedia;
    x.fail = [];
    x.uploadMedia = async (d, ct) => { if (++uploads === 2) throw new XApiError('X API 503: upload', 'definite', 503); return orig(d, ct); };
    expect((await publishDue(deps))[0].outcome).toBe('retry');
    expect(x.posts.map(p => p.text)).toEqual(['one', 'two (text only)']);
    expect((await req(rid)).result).toMatch(/Stopped at part 3, 2 of 3 posted|2 of 3/);
    clock.advance(3 * 60_000);
    expect((await publishDue(deps))[0].outcome).toBe('posted');
    expect(x.posts.map(p => [p.text, p.inReplyTo])).toEqual([['one', null], ['two (text only)', '9001'], ['three', '9002']]);
  });

  it('Undo on a partly posted thread stops the rest; Retry finishes it', async () => {
    const { tid, rid } = await makeThread(); due();
    // a cancel while a part is being sent is refused...
    const origPost = x.createTweet;
    let refused = 0;
    x.createTweet = async t => { if (t.text === 'one') refused = (await requestAction(db, { id: rid, action: 'cancel' })).status; return origPost(t); };
    // ...one between parts (here: while part 3's media uploads) stops the rest
    let stop: any = null; let uploads = 0; const origUp = x.uploadMedia;
    x.uploadMedia = async (d, ct) => { if (++uploads === 2) stop = await body(await requestAction(db, { id: rid, action: 'cancel' })); return origUp(d, ct); };
    expect((await publishDue(deps))[0].outcome).toBe('canceled');
    expect(refused).toBe(409);
    expect(stop).toMatchObject({ ok: true, stopped: true, up: 2, of: 3 });
    expect(x.posts.map(p => p.text)).toEqual(['one', 'two (text only)']);
    expect((await req(rid)).status).toBe('failed');
    const [t] = await db.select().from(threads).where(eq(threads.id, tid));
    expect(t.status).toBe('failed');
    expect((await requestAction(db, { id: rid, action: 'cancel' })).status).toBe(409); // can't go back to a draft
    x.createTweet = origPost; x.uploadMedia = origUp;
    expect((await requestAction(db, { id: rid, action: 'retry' })).status).toBe(200);
    expect((await publishDue(deps))[0].outcome).toBe('posted');
    expect(x.posts.map(p => [p.text, p.inReplyTo])).toEqual([['one', null], ['two (text only)', '9001'], ['three', '9002']]);
  });

  it('a thread that runs out of time continues on the next run', async () => {
    const { rid } = await makeThread(); due();
    let calls = 0; const orig = x.createTweet;
    x.createTweet = async t => { calls++; const r = await orig(t); if (calls === 1) clock.advance(250_000); return r; };
    expect((await publishDue(deps, { deadline: nowMs() + 240_000 }))[0].outcome).toBe('partial');
    expect((await req(rid)).result).toMatch(/1 of 3 posted, continuing/);
    expect((await publishDue(deps))[0].outcome).toBe('posted');
    expect(x.posts.map(p => p.text)).toEqual(['one', 'two (text only)', 'three']);
  });

  it('Undo before any part went out puts the thread back as a draft', async () => {
    const { tid, rid } = await makeThread();
    expect((await requestAction(db, { id: rid, action: 'cancel' })).status).toBe(200);
    const [t] = await db.select().from(threads).where(eq(threads.id, tid));
    expect(t.status).toBe('draft'); expect(t.requestId).toBeNull();
    expect((await feed(db))[0].id).toBe('thread:' + tid);
  });
});
