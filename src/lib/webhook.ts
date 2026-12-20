// Optional: tell your content pipeline about an edit or batch request the moment you send it (PIPELINE_WEBHOOK_URL).
// Without a webhook, your agent polls GET /api/agent/pending. The webhook body matches what the old Mac agent sent
// to the T3 Code webhook, plus image URLs your agent can fetch with its token.
import { and, eq, inArray, lt } from 'drizzle-orm';
import type { DB } from './db';
import { items, requests } from './db/schema';
import { env } from './env';
import { now, nowMs } from './clock';
import { refUrls } from './feed/requests';

export async function relay(db: DB, id: string, fetchFn: typeof fetch = fetch) {
  if (!env.webhookUrl) return false;
  const [x] = await db.select({ r: requests, num: items.num, title: items.title }).from(requests).leftJoin(items, eq(items.id, requests.itemId))
    .where(and(eq(requests.id, id), eq(requests.status, 'queued'), inArray(requests.kind, ['edit', 'batch'])));
  if (!x) return false;
  const p = x.r.payload || {}, images = refUrls(p.images);
  const threadNote = p.thread ? `\n\nThis edit is for the whole drafted thread "${p.title || ''}" (id ${p.thread}). Run \`node scripts/feed.mjs thread get ${p.thread}\` for its current text and order, keep the owner's own edits, make the change, then save with \`node scripts/feed.mjs thread put ${p.thread} <file.json>\`.` : '';
  const text = String(p.text || '') + threadNote + (images.length ? `\n\nReference images (fetch with the agent token, or run \`node scripts/feed.mjs refs ${x.r.id}\`): ${images.join(' , ')}` : '');
  const body = { id: x.r.id, kind: x.r.kind, piece: x.num ?? (p.thread ? 'thread' : ''), title: x.title ?? p.title ?? '', text, count: x.r.kind === 'batch' ? String(p.count || 10) : '', images };
  try {
    const res = await fetchFn(env.webhookUrl, {
      method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
      headers: { 'content-type': 'application/json', ...(env.webhookToken ? { authorization: `Bearer ${env.webhookToken}` } : {}) },
    });
    if (!res.ok) throw new Error(`webhook ${res.status}`);
    await db.update(requests).set({ status: 'sent', updatedAt: now() }).where(and(eq(requests.id, id), eq(requests.status, 'queued')));
    return true;
  } catch (e) {
    await db.update(requests).set({ result: `Webhook failed, retrying: ${(e as Error).message}`.slice(0, 300), updatedAt: now() }).where(eq(requests.id, id));
    return false;
  }
}

/** Cron: retry relays that failed or never ran. */
export async function relayPending(db: DB) {
  if (!env.webhookUrl) return 0;
  const rows = await db.select({ id: requests.id }).from(requests)
    .where(and(inArray(requests.kind, ['edit', 'batch']), eq(requests.status, 'queued'), lt(requests.createdAt, new Date(nowMs() - 60_000)))).limit(10);
  let n = 0;
  for (const r of rows) if (await relay(db, r.id)) n++;
  return n;
}
