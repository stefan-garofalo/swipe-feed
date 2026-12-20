// Web Push for the owner: store subscriptions, send when new drafts land. Failures never break publishing.
import { createRequire } from 'node:module';
import { eq } from 'drizzle-orm';
import type { DB } from './db';
import { pushSubscriptions } from './db/schema';
import { env } from './env';
import { now } from './clock';
import { bad, json } from './http';

// web-push is CJS; createRequire keeps it working under Next's ESM/serverless bundle.
const webpush = createRequire(import.meta.url)('web-push') as typeof import('web-push');

export type PushKeys = { publicKey: string; privateKey: string; subject: string };

/** All three VAPID values present and usable. Missing keys → push is a no-op. */
export function vapidConfig(): PushKeys | null {
  const publicKey = env.vapidPublicKey, privateKey = env.vapidPrivateKey, subject = env.vapidSubject;
  if (!publicKey || !privateKey) return null;
  if (!/^mailto:.+|^https?:\/\//i.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

export function pushConfigured() {
  return !!vapidConfig();
}

const ENDPOINT = /^https:\/\/\S{10,2000}$/;
const B64 = /^[A-Za-z0-9_\-+/=]{10,200}$/;

export type SubInput = { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; userAgent?: unknown };

function cleanSub(b: SubInput) {
  const endpoint = String(b.endpoint ?? '').trim();
  const p256dh = String(b.keys?.p256dh ?? '').trim();
  const auth = String(b.keys?.auth ?? '').trim();
  if (!ENDPOINT.test(endpoint)) return { error: 'bad endpoint' };
  if (!B64.test(p256dh) || !B64.test(auth)) return { error: 'bad subscription keys' };
  const userAgent = String(b.userAgent ?? '').slice(0, 400) || null;
  return { endpoint, p256dh, auth, userAgent };
}

export async function pushStatus(db: DB, endpoint?: string | null) {
  const configured = pushConfigured();
  let subscribed = false;
  if (endpoint && ENDPOINT.test(endpoint)) {
    const [row] = await db.select({ endpoint: pushSubscriptions.endpoint }).from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint)).limit(1);
    subscribed = !!row;
  }
  return json({ ok: true, configured, subscribed, publicKey: configured ? env.vapidPublicKey : null });
}

export async function pushSubscribe(db: DB, b: SubInput) {
  if (!pushConfigured()) return bad('Web Push is not configured (set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT)', 503);
  const c = cleanSub(b);
  if ('error' in c) return bad(c.error!);
  const t = now();
  await db.insert(pushSubscriptions).values({
    endpoint: c.endpoint!, p256dh: c.p256dh!, auth: c.auth!, userAgent: c.userAgent, createdAt: t, updatedAt: t,
  }).onConflictDoUpdate({
    target: pushSubscriptions.endpoint,
    set: { p256dh: c.p256dh!, auth: c.auth!, userAgent: c.userAgent, updatedAt: t },
  });
  return json({ ok: true, subscribed: true });
}

export async function pushUnsubscribe(db: DB, b: { endpoint?: unknown }) {
  const endpoint = String(b.endpoint ?? '').trim();
  if (!ENDPOINT.test(endpoint)) return bad('bad endpoint');
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  return json({ ok: true, subscribed: false });
}

export type PushPayload = { title: string; body: string; url?: string };
export type PushSend = typeof webpush.sendNotification;

/** Overridable sender for tests (web-push CJS exports are not spy-able under Vitest ESM). */
let pushSend: PushSend = (...args) => webpush.sendNotification(...args);
export function setPushSender(fn: PushSend | null) {
  pushSend = fn ?? ((...args) => webpush.sendNotification(...args));
}

/** Send to every stored subscription. Drops 404/410 endpoints. Never throws. */
export async function sendPush(db: DB, payload: PushPayload, send: PushSend = pushSend): Promise<{ sent: number; removed: number; skipped: boolean }> {
  const cfg = vapidConfig();
  if (!cfg) {
    console.info(JSON.stringify({ msg: 'web-push skipped: VAPID not configured' }));
    return { sent: 0, removed: 0, skipped: true };
  }
  webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
  const rows = await db.select().from(pushSubscriptions);
  if (!rows.length) return { sent: 0, removed: 0, skipped: false };
  const body = JSON.stringify({ title: payload.title, body: payload.body, url: payload.url || '/' });
  let sent = 0, removed = 0;
  for (const row of rows) {
    try {
      await send({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, body, { TTL: 60 * 60 * 12, urgency: 'normal' });
      sent++;
    } catch (e) {
      const status = (e as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) {
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, row.endpoint));
        removed++;
        console.info(JSON.stringify({ msg: 'web-push removed expired subscription', status, endpoint: row.endpoint.slice(0, 80) }));
      } else {
        console.error('web-push send failed', status ?? (e as Error)?.message ?? e);
      }
    }
  }
  return { sent, removed, skipped: false };
}

/** Notify the owner that new drafts are ready. Safe to call from item upsert; never throws. */
export async function notifyNewDrafts(db: DB, added: number) {
  if (added <= 0) return { sent: 0, removed: 0, skipped: true };
  try {
    return await sendPush(db, {
      title: 'New drafts ready',
      body: `${added} new post${added === 1 ? '' : 's'} ready to swipe`,
      url: '/',
    });
  } catch (e) {
    console.error('web-push notify failed', e);
    return { sent: 0, removed: 0, skipped: true };
  }
}
