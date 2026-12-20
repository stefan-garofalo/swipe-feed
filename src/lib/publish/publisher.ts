// The publisher: takes due post and thread requests and sends them to X. Run by /api/cron/publish and, for "Post now",
// right after the undo hold. Several runs may overlap; the rules below make that safe.
//
// Never twice:
//  1. claim   a request moves queued -> claimed with a fresh lock token in one conditional UPDATE; only one run wins.
//  2. ledger  right before each API call, one transaction locks the request row, checks it is still ours and live
//             (Undo takes the same lock), and inserts x_posts(request_id, part_index) as 'pending'. That pair is unique,
//             so no run can send the same part again. Outcomes: 'posted' (with the id) or 'unknown'.
//  3. unknown an API call that may have reached X (timeout, network error, 5xx) is never retried automatically:
//             the request fails with "Check X before retrying". Your Retry is the only way to send it again.
//  4. caption the same caption from another request in the last 14 days is not posted again (the Oct 30 lesson).
// Threads post part by part, each a reply to the one before; progress is saved after every part, so a retry or
// a run that ran out of time resumes at the next part and never reposts what is up.
import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, gt, inArray, lt, lte, ne, sql } from 'drizzle-orm';
import type { DB } from '../db';
import { decisions, items, media, requests, threads, xPosts, type Request, type ThreadPart, type XPost } from '../db/schema';
import { now, nowMs } from '../clock';
import { kvSet } from '../feed/common';
import { inWindow } from '../schedule/hot-hours';
import { hotHours, lastPosted, nextAutoSlot } from '../schedule/service';
import { XApiError, XMediaPending, type XApi } from '../x/client';
import { XNotConnected } from '../x/token-store';
import { quoteTweetId, tweetUrl } from '../x/text';
import type { MediaReader } from '../media';

export type PublishDeps = { db: DB; x: XApi; readMedia: MediaReader; handle?: string; log?: (msg: string, data?: unknown) => void };
export type Outcome = 'posted' | 'partial' | 'retry' | 'failed' | 'canceled' | 'busy' | 'rescheduled';

/** Same key the old agent ledger and analytics/lib/from_feed.py use. */
export const captionHash = (c: string) => createHash('sha256').update(String(c || '').replace(/\s+/g, ' ').trim().slice(0, 200).toLowerCase()).digest('hex').slice(0, 24);

const BACKOFF_MIN = [2, 5, 15, 30, 60, 120];
const MAX_ATTEMPTS = BACKOFF_MIN.length + 1;
const STALE_MS = 10 * 60_000;
const DEDUPE_MS = 14 * 86400e3;

export async function publishDue(deps: PublishDeps, { deadline = nowMs() + 240_000, limit = 10, onlyId }: { deadline?: number; limit?: number; onlyId?: string } = {}) {
  const { db } = deps;
  await sweepStale(deps);
  const due = await db.select({ id: requests.id }).from(requests)
    .where(and(inArray(requests.kind, ['post', 'thread']), eq(requests.status, 'queued'), lte(requests.runAt, now()), onlyId ? eq(requests.id, onlyId) : undefined))
    .orderBy(requests.runAt, requests.createdAt).limit(limit);
  const ran: { id: string; outcome: Outcome }[] = [];
  for (const { id } of due) {
    if (nowMs() > deadline - 20_000) break;
    ran.push({ id, outcome: await publishOne(deps, id, deadline) });
  }
  await kvSet(db, 'publisher', { ran: ran.length, dryRun: deps.x.dryRun, last: ran.slice(0, 5) });
  return ran;
}

export async function publishOne(deps: PublishDeps, id: string, deadline = nowMs() + 240_000): Promise<Outcome> {
  const { db } = deps;
  const [pre] = await db.select().from(requests).where(eq(requests.id, id));
  if (!pre || pre.status !== 'queued') return 'busy';
  if (await respace(deps, pre)) return 'rescheduled';
  const token = randomUUID(), t = now();
  const [r] = await db.update(requests)
    .set({ status: 'claimed', lockToken: token, claimedAt: t, attempts: sql`${requests.attempts} + 1`, updatedAt: t })
    .where(and(eq(requests.id, id), eq(requests.status, 'queued'), lte(requests.runAt, t))).returning();
  if (!r) return 'busy';
  await db.update(decisions).set({ status: 'posting', updatedAt: t }).where(and(eq(decisions.requestId, id), inArray(decisions.status, ['queued', 'scheduled'])));
  try {
    return r.kind === 'thread' ? await postThread(deps, r, token, deadline) : await postSingle(deps, r, token, deadline);
  } catch (e) {
    deps.log?.('publish error', { id, error: (e as Error).message });
    return handleError(deps, r, token, e, '');
  }
}

/**
 * Auto-scheduled posts keep their spacing even if something went out after they were scheduled ("Post now", a manual
 * time), and a post the cron reaches long after its slot, outside the window, waits for the next slot instead of
 * going out at night.
 */
async function respace({ db }: PublishDeps, r: Request) {
  if (r.scheduleMode !== 'auto') return false;
  if (r.kind === 'thread') {
    const [th] = await db.select({ parts: threads.parts }).from(threads).where(eq(threads.requestId, r.id));
    if ((th?.parts || []).some(p => p.tweetId)) return false; // finishing a started thread never waits
  }
  const w = await hotHours(db), t = nowMs();
  const last = await lastPosted(db, r.id);
  const tooClose = last > 0 && t - last < w.spacingMs;
  const lateAtNight = !inWindow(t, w) && t - (r.runAt?.getTime() ?? t) > 60 * 60_000;
  if (!tooClose && !lateAtNight) return false;
  const slot = await nextAutoSlot(db, r.id, t);
  const why = tooClose ? `another post went out ${Math.round((t - last) / 60000)} min ago` : 'its slot passed outside hot hours';
  const u = await db.update(requests).set({ runAt: slot, result: `Moved to the next hot-hours slot: ${why}`, updatedAt: now() })
    .where(and(eq(requests.id, r.id), eq(requests.status, 'queued'))).returning({ id: requests.id });
  if (u.length) await db.update(decisions).set({ scheduleAt: slot, status: 'scheduled', updatedAt: now() }).where(eq(decisions.requestId, r.id));
  return u.length > 0;
}

// ---- one standalone post ----
async function postSingle(deps: PublishDeps, r: Request, token: string, deadline: number): Promise<Outcome> {
  const { db, x } = deps, p = r.payload || {}, caption = String(p.caption ?? '').trim();
  if (!caption) return fail(deps, r, token, 'caption is empty');
  const done = await existing(db, r.id, 0);
  if (done?.status === 'posted') return finish(deps, r, token, done.tweetId!, done.url, 'posted');
  if (done) return fail(deps, r, token, 'An earlier attempt may have reached X (unknown outcome). Check X before retrying.');
  const dup = await sameCaption(deps, r.id, caption);
  if (dup?.status === 'posted') return finish(deps, r, token, dup.tweetId!, dup.url, 'already posted (same caption), not posted again');
  if (dup) return fail(deps, r, token, 'The same caption may already be on X (an earlier attempt had an unknown outcome). Not posted again. Check X.');

  let mediaIds: string[] = [];
  if (p.media) {
    await progress(db, r.id, token, 'Uploading media to X');
    try {
      mediaIds = [await mediaIdFor(deps, String(p.media), r.xMediaIds?.[0] ?? null, deadline)];
    } catch (e) {
      if (e instanceof XMediaPending) return waitForMedia(deps, r, token, e.mediaId, () => db.update(requests).set({ xMediaIds: [e.mediaId] }).where(eq(requests.id, r.id)));
      throw e;
    }
    await db.update(requests).set({ xMediaIds: mediaIds }).where(eq(requests.id, r.id));
  }
  const go = await commit(deps, r, token, 0, caption, p.num ?? null, 'Sending to X');
  if (go !== 'go') return go;
  const posted = await send(deps, r, 0, { text: caption, mediaIds, quoteTweetId: quoteTweetId(p.quoteUrl) });
  return finish(deps, r, token, posted.id, posted.url, x.dryRun ? `Dry run: nothing sent to X (${posted.id})` : 'posted');
}

// ---- a thread ----
async function postThread(deps: PublishDeps, r: Request, token: string, deadline: number): Promise<Outcome> {
  const { db, x } = deps, want: { itemId: string | null; num: number | null; text: string }[] = r.payload?.parts || [];
  const [th] = await db.select().from(threads).where(eq(threads.requestId, r.id));
  if (!th) return fail(deps, r, token, 'the thread is gone');
  const N = want.length, prog: ThreadPart[] = want.map((w, i) => ({ ...(th.parts?.[i] || {}), itemId: w.itemId, text: w.text }));
  if (!N) return fail(deps, r, token, 'the thread has no posts');
  await db.update(threads).set({ status: 'posting', updatedAt: now() }).where(eq(threads.id, th.id));
  const up = () => prog.filter(q => q.tweetId).length;
  const save = async (extra: Partial<typeof threads.$inferInsert> = {}) => db.update(threads).set({ parts: prog, updatedAt: now(), ...extra }).where(eq(threads.id, th.id));

  for (let i = 0; i < N; i++) {
    if (prog[i].tweetId) continue;
    const ofN = `${up()} of ${N} posted`, part = want[i];
    if (i && !prog[i - 1].tweetId) return fail(deps, r, token, `Part ${i} has no post id, so part ${i + 1} can't reply to it. Check X. ${ofN}.`);
    if (nowMs() > deadline - 20_000) return requeue(deps, r, token, now(), `${ofN}, continuing`, { refund: true });
    const done = await existing(db, r.id, i);
    if (done?.status === 'posted') { prog[i] = { ...prog[i], tweetId: done.tweetId, url: done.url }; await save(); continue; }
    if (done) return fail(deps, r, token, `Part ${i + 1} may already be on X (unknown outcome). Check X before retrying. ${ofN}.`);
    if (i === 0) {
      const dup = await sameCaption(deps, r.id, part.text);
      if (dup) return fail(deps, r, token, `The first post's text ${dup.status === 'posted' ? `already went out${dup.url ? ' as ' + dup.url : ''}` : 'may already be on X (unknown outcome)'}. Not posted again.`);
    }
    let posted;
    try {
      let mediaIds: string[] = [];
      if (part.itemId) {
        const [it] = await db.select({ media: items.media }).from(items).where(eq(items.id, part.itemId));
        if (it?.media) {
          await progress(db, r.id, token, `Uploading media for part ${i + 1} of ${N}`);
          try {
            mediaIds = [await mediaIdFor(deps, it.media, prog[i].media?.id ?? null, deadline)];
          } catch (e) {
            if (e instanceof XMediaPending) return waitForMedia(deps, r, token, e.mediaId, async () => { prog[i].media = { id: e.mediaId, at: now().toISOString() }; await save(); });
            throw e;
          }
          prog[i].media = { id: mediaIds[0], at: now().toISOString() }; await save();
        }
      }
      const go = await commit(deps, r, token, i, part.text, part.num, `Sending part ${i + 1} of ${N} to X`);
      if (go !== 'go') return go;
      posted = await send(deps, r, i, { text: part.text, mediaIds, inReplyTo: i ? prog[i - 1].tweetId : null });
    } catch (e) {
      return handleError(deps, r, token, e, `Stopped at part ${i + 1}, ${ofN}. `);
    }
    prog[i] = { ...prog[i], tweetId: posted.id, url: posted.url };
    await save({ url: prog[0].url ?? null });
    await db.update(requests).set({ result: `Posted ${i + 1} of ${N}`, xTweetId: prog[0].tweetId, claimedAt: now(), updatedAt: now() }).where(eq(requests.id, r.id));
  }
  return finish(deps, r, token, prog[0].tweetId!, prog[0].url ?? null, x.dryRun ? `Dry run: ${N} posts, nothing sent to X` : `${N} posts in the thread`);
}

// ---- steps ----
const existing = async (db: DB, requestId: string, partIndex: number) =>
  (await db.select().from(xPosts).where(and(eq(xPosts.requestId, requestId), eq(xPosts.partIndex, partIndex))))[0] as XPost | undefined;

async function sameCaption({ db, x }: PublishDeps, requestId: string, text: string) {
  const [dup] = await db.select().from(xPosts).where(and(
    eq(xPosts.captionHash, captionHash(text)), ne(xPosts.requestId, requestId), eq(xPosts.partIndex, 0), eq(xPosts.dry, x.dryRun),
    gt(xPosts.createdAt, new Date(nowMs() - DEDUPE_MS)),
  )).orderBy(desc(xPosts.createdAt)).limit(1);
  return dup;
}

async function mediaIdFor({ db, x, readMedia }: PublishDeps, key: string, saved: string | null, deadline: number) {
  if (saved) {
    try { if (await x.waitMedia(saved, { deadline })) return saved; } catch (e) { if (e instanceof XMediaPending) throw e; }
  }
  const [row] = await db.select({ contentType: media.contentType }).from(media).where(eq(media.key, key));
  const { data, contentType } = await readMedia(key);
  return x.uploadMedia(data, row?.contentType || contentType, { deadline });
}

/** The commit point. After this returns 'go', Undo is refused and this part is never sent again by any run. */
async function commit({ db, x }: PublishDeps, r: Request, token: string, partIndex: number, text: string, num: number | null, label: string): Promise<'go' | Outcome> {
  return db.transaction(async tx => {
    const [cur] = await tx.select({ status: requests.status, lockToken: requests.lockToken }).from(requests).where(eq(requests.id, r.id)).for('update');
    if (!cur || cur.lockToken !== token || !['claimed', 'posting'].includes(cur.status)) return 'canceled' as const;
    const t = now();
    const ins = await tx.insert(xPosts).values({ id: randomUUID(), requestId: r.id, partIndex, captionHash: captionHash(text), status: 'pending', num, dry: x.dryRun, createdAt: t, updatedAt: t })
      .onConflictDoNothing().returning({ id: xPosts.id });
    if (!ins.length) return 'busy' as const;
    await tx.update(requests).set({ status: 'posting', result: label, claimedAt: t, updatedAt: t }).where(eq(requests.id, r.id));
    return 'go' as const;
  });
}

async function send({ db, x, handle }: PublishDeps, r: Request, partIndex: number, t: Parameters<XApi['createTweet']>[0]) {
  const where = and(eq(xPosts.requestId, r.id), eq(xPosts.partIndex, partIndex));
  try {
    const res = await x.createTweet(t);
    const url = x.dryRun ? null : tweetUrl(res.id, handle);
    await db.update(xPosts).set({ status: 'posted', tweetId: res.id, url, updatedAt: now() }).where(where);
    return { id: res.id, url };
  } catch (e) {
    // Only the client can tell that a call may have reached X, and it says so with kind 'unknown'. Anything else (X refused it,
    // no token, a failure before the request left) means nothing went out, so the ledger row goes and a retry is allowed.
    if (e instanceof XApiError && e.kind === 'unknown') await db.update(xPosts).set({ status: 'unknown', error: String(e.message).slice(0, 500), updatedAt: now() }).where(where);
    else await db.delete(xPosts).where(and(where, eq(xPosts.status, 'pending')));
    throw e;
  }
}

async function progress(db: DB, id: string, token: string, result: string) {
  await db.update(requests).set({ status: 'posting', result, claimedAt: now(), updatedAt: now() }).where(and(eq(requests.id, id), eq(requests.lockToken, token), inArray(requests.status, ['claimed', 'posting'])));
}

async function finish({ db }: PublishDeps, r: Request, token: string, tweetId: string, url: string | null, result: string): Promise<Outcome> {
  const t = now();
  await db.transaction(async tx => {
    // Recorded even if you hit Undo in the last moment: it is on X, so the app must say so.
    await tx.update(requests).set({ status: 'posted', result, xTweetId: tweetId, postedAt: t, lockToken: null, updatedAt: t }).where(eq(requests.id, r.id));
    await tx.update(decisions).set({ status: 'posted', tweetUrl: url, xTweetId: tweetId, error: null, updatedAt: t }).where(eq(decisions.requestId, r.id));
    if (r.kind === 'thread') await tx.update(threads).set({ status: 'posted', url: sql`coalesce(${threads.url}, ${url})`, updatedAt: t }).where(eq(threads.requestId, r.id));
  });
  return 'posted';
}

async function fail({ db }: PublishDeps, r: Request, token: string, msg: string): Promise<Outcome> {
  const t = now();
  const u = await db.update(requests).set({ status: 'failed', result: msg.slice(0, 1000), lockToken: null, updatedAt: t })
    .where(and(eq(requests.id, r.id), eq(requests.lockToken, token))).returning({ id: requests.id });
  if (!u.length) return 'canceled';
  await db.update(decisions).set({ status: 'failed', error: msg.slice(0, 1000), updatedAt: t }).where(and(eq(decisions.requestId, r.id), ne(decisions.status, 'posted')));
  if (r.kind === 'thread') await db.update(threads).set({ status: 'failed', updatedAt: t }).where(eq(threads.requestId, r.id));
  return 'failed';
}

async function requeue({ db }: PublishDeps, r: Request, token: string, at: Date, msg: string, { refund = false } = {}): Promise<Outcome> {
  const t = now();
  const u = await db.update(requests).set({
    status: 'queued', runAt: at, result: msg.slice(0, 1000), lockToken: null, updatedAt: t,
    ...(refund ? { attempts: sql`greatest(${requests.attempts} - 1, 0)` } : {}),
  }).where(and(eq(requests.id, r.id), eq(requests.lockToken, token), inArray(requests.status, ['claimed', 'posting']))).returning({ id: requests.id });
  if (!u.length) return 'canceled';
  await db.update(decisions).set({ status: 'scheduled', scheduleAt: at, updatedAt: t }).where(and(eq(decisions.requestId, r.id), ne(decisions.status, 'posted')));
  if (r.kind === 'thread') await db.update(threads).set({ status: 'queued', updatedAt: t }).where(eq(threads.requestId, r.id));
  return refund ? 'partial' : 'retry';
}

async function waitForMedia(deps: PublishDeps, r: Request, token: string, mediaId: string, saveId: () => Promise<unknown>) {
  await saveId();
  return requeue(deps, r, token, new Date(nowMs() + 30_000), 'X is still processing the video, checking again shortly', { refund: true });
}

const hhmm = (d: Date) => d.toISOString().slice(11, 16) + ' UTC';
async function handleError(deps: PublishDeps, r: Request, token: string, e: unknown, prefix: string): Promise<Outcome> {
  const msg = String((e as Error)?.message || e).slice(0, 400);
  // No usable X connection: nothing was sent. Wait for Connect X without using up attempts.
  if (e instanceof XNotConnected) return requeue(deps, r, token, new Date(nowMs() + 5 * 60_000), `${prefix}${msg}`, { refund: true });
  if (e instanceof XApiError && e.kind === 'unknown') return fail(deps, r, token, `${prefix}Check X before retrying: ${msg}`);
  // Transient: network trouble before anything was sent, X 5xx on upload, rate limits, Blob hiccups. Permanent: X said no (4xx).
  const transient = !(e instanceof XApiError) || e.kind === 'rate_limited' || e.status == null || e.status >= 500;
  if (transient && r.attempts < MAX_ATTEMPTS) {
    const at = new Date(e instanceof XApiError && e.retryAt ? e.retryAt : nowMs() + BACKOFF_MIN[Math.max(0, r.attempts - 1)] * 60_000);
    return requeue(deps, r, token, at, `${prefix}Not posted yet, retrying at ${hhmm(at)} (attempt ${r.attempts + 1}): ${msg}`);
  }
  return fail(deps, r, token, `${prefix}${msg}`);
}

/** Runs that died mid-flight (timeout, crash): with a part in 'pending' the outcome is unknown, otherwise try again. */
export async function sweepStale({ db }: PublishDeps) {
  const stale = await db.select().from(requests).where(and(
    inArray(requests.kind, ['post', 'thread']), inArray(requests.status, ['claimed', 'posting']), lt(requests.claimedAt, new Date(nowMs() - STALE_MS)),
  ));
  for (const r of stale) {
    await db.transaction(async tx => {
      const [cur] = await tx.select().from(requests).where(eq(requests.id, r.id)).for('update');
      if (!cur || !['claimed', 'posting'].includes(cur.status) || +cur.claimedAt! !== +r.claimedAt!) return;
      const pending = await tx.update(xPosts).set({ status: 'unknown', error: 'publisher stopped mid-call', updatedAt: now() })
        .where(and(eq(xPosts.requestId, r.id), eq(xPosts.status, 'pending'))).returning({ id: xPosts.id });
      const t = now();
      if (pending.length) {
        const msg = 'The publisher stopped while sending to X. Check X before retrying.';
        await tx.update(requests).set({ status: 'failed', result: msg, lockToken: null, updatedAt: t }).where(eq(requests.id, r.id));
        await tx.update(decisions).set({ status: 'failed', error: msg, updatedAt: t }).where(and(eq(decisions.requestId, r.id), ne(decisions.status, 'posted')));
        if (r.kind === 'thread') await tx.update(threads).set({ status: 'failed', updatedAt: t }).where(eq(threads.requestId, r.id));
      } else {
        await tx.update(requests).set({ status: 'queued', runAt: t, result: 'The publisher restarted, trying again', lockToken: null, updatedAt: t }).where(eq(requests.id, r.id));
      }
    });
  }
  return stale.length;
}
