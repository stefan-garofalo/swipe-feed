// Agent-facing read/write over drafts, decisions and the posting queue (Bearer AGENT_TOKEN).
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { DB } from '../db';
import { decisions, items, requests, threads, type Quote } from '../db/schema';
import { iso, now } from '../clock';
import { env } from '../env';
import { bad, json } from '../http';
import { zoned } from '../schedule/hot-hours';
import { quoteUrl, xLength } from '../x/text';
import { connectionStatus } from '../x/token-store';
import { itemOut, mediaPath } from './common';
import { clearRejection } from './rejections';
import { requestAction } from './requests';

const OPEN_POST = ['queued', 'claimed', 'posting'];

/** Wall-clock string in the preferred posting timezone (default Europe/Rome). */
export function localSlot(at: Date | null | undefined, timeZone = env.timeZone): string | null {
  if (!at) return null;
  const z = zoned(+at, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${z.y}-${pad(z.m)}-${pad(z.d)} ${pad(z.h)}:${pad(z.mi)} ${timeZone}`;
}

function cleanQuote(q: unknown): Quote | null | undefined {
  if (q === undefined) return undefined;
  if (q === null) return null;
  if (typeof q === 'string') {
    const url = quoteUrl(q);
    if (!url) throw new Error('the quote link must be an X post link');
    return { url, handle: '', name: '', text: '' };
  }
  if (typeof q === 'object') {
    const o = q as Record<string, unknown>;
    if (o.url == null || o.url === '') return null;
    const url = quoteUrl(o.url);
    if (!url) throw new Error('the quote link must be an X post link');
    return {
      url,
      handle: String(o.handle ?? '').slice(0, 60),
      name: String(o.name ?? '').slice(0, 120),
      text: String(o.text ?? '').slice(0, 1200),
    };
  }
  throw new Error('bad quote');
}

type DecisionRow = typeof decisions.$inferSelect;
type RequestRow = typeof requests.$inferSelect;

function decisionOut(d: DecisionRow | null | undefined) {
  if (!d) return null;
  return {
    status: d.status,
    caption: d.caption,
    note: d.note,
    scheduleAt: iso(d.scheduleAt),
    scheduleAtLocal: localSlot(d.scheduleAt),
    tweetUrl: d.tweetUrl,
    xTweetId: d.xTweetId,
    error: d.error,
    requestId: d.requestId,
    updatedAt: iso(d.updatedAt),
  };
}

function requestOut(r: RequestRow | null | undefined) {
  if (!r) return null;
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    runAt: iso(r.runAt),
    runAtLocal: localSlot(r.runAt),
    scheduleMode: r.scheduleMode,
    result: r.result,
    xTweetId: r.xTweetId,
    postedAt: iso(r.postedAt),
    attempts: r.attempts,
  };
}

export function agentItemDetail(
  i: typeof items.$inferSelect,
  d: DecisionRow | null | undefined,
  r: RequestRow | null | undefined,
) {
  return {
    ...itemOut(i),
    mediaKey: i.media,
    thumbKey: i.thumb,
    updatedAt: iso(i.updatedAt),
    restoredAt: iso(i.restoredAt),
    threadId: i.threadId,
    decision: decisionOut(d),
    request: requestOut(r),
    status: d?.status ?? null,
    tweetUrl: d?.tweetUrl ?? null,
    scheduledAt: iso(d?.scheduleAt ?? r?.runAt ?? null),
    scheduledAtLocal: localSlot(d?.scheduleAt ?? r?.runAt ?? null),
  };
}

async function loadItemBundle(db: DB, id: string) {
  const [row] = await db.select({ i: items, d: decisions })
    .from(items).leftJoin(decisions, eq(decisions.itemId, items.id)).where(eq(items.id, id));
  if (!row) return null;
  let req: RequestRow | null = null;
  if (row.d?.requestId) {
    const [r] = await db.select().from(requests).where(eq(requests.id, row.d.requestId));
    req = r ?? null;
  }
  return { item: row.i, decision: row.d, request: req };
}

/** GET /api/agent/items — list with optional ?batch=&status= */
export async function agentListItems(db: DB, url: URL) {
  const batch = url.searchParams.get('batch');
  const status = url.searchParams.get('status'); // undecided | pass | queued | scheduled | posting | posted | failed | edit | …
  const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit') || '100', 10) || 100));
  const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);

  const conds = [];
  if (batch != null && batch !== '') conds.push(eq(items.batch, batch));
  if (status === 'undecided' || status === 'draft') conds.push(sql`${decisions.itemId} is null`);
  else if (status) conds.push(eq(decisions.status, status));

  const where = conds.length ? and(...conds) : undefined;
  const rows = await db.select({ i: items, d: decisions })
    .from(items).leftJoin(decisions, eq(decisions.itemId, items.id))
    .where(where)
    .orderBy(desc(items.created), desc(items.num))
    .limit(limit).offset(offset);

  const reqIds = [...new Set(rows.map(r => r.d?.requestId).filter((x): x is string => !!x))];
  const reqRows = reqIds.length
    ? await db.select().from(requests).where(inArray(requests.id, reqIds))
    : [];
  const byReq = Object.fromEntries(reqRows.map(r => [r.id, r]));

  return json({
    items: rows.map(r => agentItemDetail(r.i, r.d, r.d?.requestId ? byReq[r.d.requestId] : null)),
    limit, offset, timeZone: env.timeZone,
  });
}

export async function agentItem(db: DB, id: string) {
  const b = await loadItemBundle(db, id);
  if (!b) return bad('unknown item', 404);
  return json({ item: agentItemDetail(b.item, b.decision, b.request), timeZone: env.timeZone });
}

export type AgentPatch = {
  caption?: unknown;
  alts?: unknown;
  quote?: unknown;
  quoteUrl?: unknown;
  title?: unknown;
  numbers?: unknown;
  source?: unknown;
  scheduled_at?: unknown;
  scheduleAt?: unknown;
  decision?: unknown;
};

/** PATCH /api/agent/items/[id] — partial update of draft fields, quote, schedule, or decision. */
export async function agentPatchItem(db: DB, id: string, b: AgentPatch) {
  const bundle = await loadItemBundle(db, id);
  if (!bundle) return bad('unknown item', 404);
  const t = now();
  const patch: Partial<typeof items.$inferInsert> = { updatedAt: t };
  let touched = false;

  if (b.caption !== undefined) {
    const caption = String(b.caption ?? '');
    if (xLength(caption) > env.captionMax) return bad(`caption is over ${env.captionMax} characters`);
    patch.caption = caption.slice(0, 25000);
    touched = true;
  }
  if (b.title !== undefined) { patch.title = String(b.title ?? '').slice(0, 300); touched = true; }
  if (b.numbers !== undefined) { patch.numbers = String(b.numbers ?? '').slice(0, 8000); touched = true; }
  if (b.source !== undefined) { patch.source = String(b.source ?? '').slice(0, 2000); touched = true; }
  if (b.alts !== undefined) {
    if (!Array.isArray(b.alts)) return bad('alts must be a list of strings');
    patch.alts = b.alts.filter(a => typeof a === 'string' && a.trim()).map(a => String(a).slice(0, 25000)).slice(0, 12);
    touched = true;
  }
  if (b.quote !== undefined || b.quoteUrl !== undefined) {
    try {
      const raw = b.quote !== undefined ? b.quote : b.quoteUrl;
      patch.quote = cleanQuote(raw) ?? null;
      touched = true;
    } catch (e) { return bad((e as Error).message); }
  }

  if (touched) {
    await db.update(items).set(patch).where(eq(items.id, id));
    // Keep a queued/scheduled post's payload in sync when caption or quote changes.
    if (bundle.request && OPEN_POST.includes(bundle.request.status) && bundle.request.kind === 'post') {
      const payload = { ...(bundle.request.payload || {}) } as Record<string, unknown>;
      if (b.caption !== undefined) payload.caption = patch.caption;
      if (b.quote !== undefined || b.quoteUrl !== undefined) {
        const q = patch.quote as Quote | null | undefined;
        if (q === null) delete payload.quoteUrl;
        else if (q?.url) payload.quoteUrl = q.url;
      }
      if (b.title !== undefined) payload.title = patch.title;
      await db.update(requests).set({ payload, updatedAt: t }).where(eq(requests.id, bundle.request.id));
      if (bundle.decision && b.caption !== undefined) {
        await db.update(decisions).set({ caption: String(patch.caption ?? ''), updatedAt: t }).where(eq(decisions.itemId, id));
      }
    }
  }

  const scheduleRaw = b.scheduled_at !== undefined ? b.scheduled_at : b.scheduleAt;
  if (scheduleRaw !== undefined) {
    const d = new Date(String(scheduleRaw ?? ''));
    if (isNaN(+d)) return bad('bad schedule time');
    if (d.getTime() - t.getTime() > 60 * 24 * 3600e3) return bad('that time is more than 60 days out, check the year');
    if (!bundle.request || !OPEN_POST.includes(bundle.request.status) || !['post', 'thread'].includes(bundle.request.kind)) {
      return bad('item has no queued/scheduled post to reschedule', 409);
    }
    if (bundle.request.status !== 'queued') return bad('already started — cannot reschedule', 409);
    await db.update(requests).set({ runAt: d, scheduleMode: 'at', updatedAt: t }).where(eq(requests.id, bundle.request.id));
    await db.update(decisions).set({ scheduleAt: d, status: 'scheduled', updatedAt: t }).where(eq(decisions.requestId, bundle.request.id));
  }

  if (b.decision !== undefined) {
    const dec = b.decision;
    if (dec === null || dec === 'undo' || dec === 'draft') {
      if (bundle.decision?.requestId) {
        const c = await requestAction(db, { id: bundle.decision.requestId, action: 'cancel' });
        if (!c.ok) return c;
      }
      await db.delete(decisions).where(eq(decisions.itemId, id));
      await clearRejection(db, id);
      await db.update(items).set({ deferredAt: null, updatedAt: t }).where(eq(items.id, id));
    } else if (dec === 'pass' || dec === 'skip') {
      if (bundle.decision?.requestId && OPEN_POST.includes(bundle.request?.status || '')) {
        const c = await requestAction(db, { id: bundle.decision.requestId, action: 'cancel' });
        if (!c.ok) return c;
      }
      await db.insert(decisions).values({
        itemId: id, status: 'pass', version: bundle.item.version, updatedAt: t,
        caption: null, note: null, scheduleAt: null, tweetUrl: null, xTweetId: null, error: null, requestId: null,
      }).onConflictDoUpdate({
        target: decisions.itemId,
        set: { status: 'pass', caption: null, note: null, scheduleAt: null, tweetUrl: null, xTweetId: null, error: null, requestId: null, version: bundle.item.version, updatedAt: t },
      });
    } else {
      return bad("decision must be 'pass', 'undo', or null");
    }
  }

  if (!touched && scheduleRaw === undefined && b.decision === undefined) {
    return bad('no fields to update');
  }

  const next = await loadItemBundle(db, id);
  return json({ ok: true, item: next && agentItemDetail(next.item, next.decision, next.request), timeZone: env.timeZone });
}

/** DELETE /api/agent/items/[id] — remove a draft (or skipped) item; refuses posted/in-flight posts. */
export async function agentDeleteItem(db: DB, id: string) {
  const bundle = await loadItemBundle(db, id);
  if (!bundle) return bad('unknown item', 404);
  const st = bundle.decision?.status;
  if (st && !['pass', 'edit'].includes(st)) {
    if (bundle.request && OPEN_POST.includes(bundle.request.status)) {
      return bad('cancel the queued post first (or set decision to undo)', 409);
    }
    if (['posted', 'posting', 'queued', 'scheduled', 'failed'].includes(st || '')) {
      return bad(`cannot delete item with status ${st}`, 409);
    }
  }
  if (bundle.decision?.requestId && bundle.decision.status === 'edit') {
    await db.update(requests).set({ status: 'canceled', result: 'item deleted', updatedAt: now() })
      .where(and(eq(requests.id, bundle.decision.requestId), inArray(requests.status, ['queued', 'claimed', 'sent', 'working'])));
  }
  // Drop from any draft thread parts referencing it
  const drafts = await db.select().from(threads).where(eq(threads.status, 'draft'));
  for (const th of drafts) {
    if (!(th.parts || []).some(p => p.itemId === id)) continue;
    const parts = (th.parts || []).filter(p => p.itemId !== id);
    await db.update(threads).set({ parts, updatedAt: now() }).where(eq(threads.id, th.id));
  }
  await db.delete(decisions).where(eq(decisions.itemId, id));
  await clearRejection(db, id);
  await db.delete(items).where(eq(items.id, id));
  return json({ ok: true, deleted: id });
}

/** GET /api/agent/queue — queued/scheduled posts in chronological order with Rome slot times. */
export async function agentQueue(db: DB) {
  const rows = await db.select({
    r: requests,
    d: decisions,
    title: items.title,
    num: items.num,
    media: items.media,
    thumb: items.thumb,
  }).from(requests)
    .leftJoin(decisions, eq(decisions.requestId, requests.id))
    .leftJoin(items, eq(items.id, requests.itemId))
    .where(and(inArray(requests.kind, ['post', 'thread']), inArray(requests.status, OPEN_POST)))
    .orderBy(asc(requests.runAt), asc(requests.createdAt));

  return json({
    timeZone: env.timeZone,
    queue: rows.map(({ r, d, title, num, media, thumb }) => {
      const p = (r.payload || {}) as Record<string, unknown>;
      return {
        requestId: r.id,
        itemId: r.itemId,
        kind: r.kind,
        status: r.status,
        scheduleMode: r.scheduleMode,
        runAt: iso(r.runAt),
        runAtLocal: localSlot(r.runAt),
        decisionStatus: d?.status ?? null,
        caption: (typeof p.caption === 'string' ? p.caption : d?.caption) || null,
        quoteUrl: typeof p.quoteUrl === 'string' ? p.quoteUrl : null,
        title: title ?? (typeof p.title === 'string' ? p.title : null),
        num,
        thumb: mediaPath(thumb) || mediaPath(media),
        result: r.result,
        xTweetId: r.xTweetId,
        attempts: r.attempts,
        createdAt: iso(r.createdAt),
        updatedAt: iso(r.updatedAt),
      };
    }),
  });
}

export async function agentXStatus(db: DB) {
  return json({ ok: true, x: await connectionStatus(db), timeZone: env.timeZone });
}
