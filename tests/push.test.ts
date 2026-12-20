import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { DB } from '@/lib/db';
import { media, pushSubscriptions } from '@/lib/db/schema';
import { clock, nowMs } from '@/lib/clock';
import { upsertItems } from '@/lib/feed/items';
import { notifyNewDrafts, pushStatus, pushSubscribe, pushUnsubscribe, sendPush, setPushSender, vapidConfig } from '@/lib/push';
import { body, rome, testDb } from './helpers';

const webpush = createRequire(import.meta.url)('web-push') as typeof import('web-push');
const KEYS = webpush.generateVAPIDKeys();
const ENDPOINT = 'https://push.example/subscription/abc123xyz';
const SUB = {
  endpoint: ENDPOINT,
  keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0tXTbxMkqqS4fh6dLxtpLf9kxtJEpj2S9xwA', auth: 'tBHItJI5svbpez7NY4XR4w' },
  userAgent: 'TestAgent/1.0',
};

let db: DB;
const envSnap: Record<string, string | undefined> = {};

function setVapid(on: boolean) {
  if (on) {
    process.env.VAPID_PUBLIC_KEY = KEYS.publicKey;
    process.env.VAPID_PRIVATE_KEY = KEYS.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:owner@example.com';
  } else {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
  }
}

beforeEach(async () => {
  for (const k of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) envSnap[k] = process.env[k];
  setPushSender(null);
  clock.set(rome('2026-12-21', '10:00'));
  db = await testDb();
  await db.insert(media).values({ key: 'm/p1.png', url: 'https://blob.example/m/p1.png', contentType: 'image/png', size: 1, createdAt: new Date(nowMs()) });
});
afterEach(() => {
  clock.reset();
  setPushSender(null);
  for (const [k, v] of Object.entries(envSnap)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('vapid config', () => {
  it('is null when keys are missing', () => {
    setVapid(false);
    expect(vapidConfig()).toBeNull();
  });
  it('loads when all three are set', () => {
    setVapid(true);
    expect(vapidConfig()).toEqual({ publicKey: KEYS.publicKey, privateKey: KEYS.privateKey, subject: 'mailto:owner@example.com' });
  });
});

describe('push subscription CRUD', () => {
  beforeEach(() => setVapid(true));

  it('subscribes, reports status, and unsubscribes', async () => {
    expect((await body(await pushStatus(db, ENDPOINT))).subscribed).toBe(false);
    expect((await body(await pushSubscribe(db, SUB))).ok).toBe(true);
    const st = await body(await pushStatus(db, ENDPOINT));
    expect(st).toMatchObject({ configured: true, subscribed: true, publicKey: KEYS.publicKey });
    const [row] = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, ENDPOINT));
    expect(row).toMatchObject({ p256dh: SUB.keys.p256dh, auth: SUB.keys.auth, userAgent: 'TestAgent/1.0' });
    expect((await body(await pushUnsubscribe(db, { endpoint: ENDPOINT }))).subscribed).toBe(false);
    expect((await db.select().from(pushSubscriptions)).length).toBe(0);
  });

  it('upserts the same endpoint with new keys', async () => {
    await pushSubscribe(db, SUB);
    const next = { ...SUB, keys: { ...SUB.keys, auth: 'abcdefghijklmnopqrstuv' }, userAgent: 'Other/2' };
    await pushSubscribe(db, next);
    const rows = await db.select().from(pushSubscriptions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ auth: 'abcdefghijklmnopqrstuv', userAgent: 'Other/2' });
  });

  it('refuses a bad endpoint', async () => {
    const r = await body(await pushSubscribe(db, { endpoint: 'http://insecure', keys: SUB.keys }));
    expect(r.status).toBe(400);
  });

  it('returns 503 when VAPID is not configured', async () => {
    setVapid(false);
    const r = await body(await pushSubscribe(db, SUB));
    expect(r.status).toBe(503);
  });
});

describe('push dispatch', () => {
  it('skips gracefully when VAPID env vars are absent', async () => {
    setVapid(false);
    const send = vi.fn();
    const r = await sendPush(db, { title: 't', body: 'b' }, send as never);
    expect(r).toEqual({ sent: 0, removed: 0, skipped: true });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends to stored subscriptions', async () => {
    setVapid(true);
    await pushSubscribe(db, SUB);
    const send = vi.fn(async () => ({ statusCode: 201 }));
    const r = await sendPush(db, { title: 'New drafts ready', body: '2 new posts ready to swipe' }, send as never);
    expect(r).toEqual({ sent: 1, removed: 0, skipped: false });
    expect(send).toHaveBeenCalledOnce();
    const call = send.mock.calls[0] as unknown as [{ endpoint: string; keys: { p256dh: string; auth: string } }, string];
    expect(call[0]).toMatchObject({ endpoint: ENDPOINT, keys: { p256dh: SUB.keys.p256dh, auth: SUB.keys.auth } });
    expect(JSON.parse(call[1])).toEqual({ title: 'New drafts ready', body: '2 new posts ready to swipe', url: '/' });
  });

  it('removes 410 Gone subscriptions', async () => {
    setVapid(true);
    await pushSubscribe(db, SUB);
    await pushSubscribe(db, { ...SUB, endpoint: 'https://push.example/subscription/other' });
    const send = vi.fn(async (sub: { endpoint: string }) => {
      if (sub.endpoint === ENDPOINT) {
        throw Object.assign(new Error('Gone'), { statusCode: 410 });
      }
      return { statusCode: 201 };
    });
    const r = await sendPush(db, { title: 't', body: 'b' }, send as never);
    expect(r).toEqual({ sent: 1, removed: 1, skipped: false });
    const left = await db.select().from(pushSubscriptions);
    expect(left.map(x => x.endpoint)).toEqual(['https://push.example/subscription/other']);
  });

  it('also cleans up on 404', async () => {
    setVapid(true);
    await pushSubscribe(db, SUB);
    const send = vi.fn(async () => { throw Object.assign(new Error('Not Found'), { statusCode: 404 }); });
    const r = await sendPush(db, { title: 't', body: 'b' }, send as never);
    expect(r.removed).toBe(1);
    expect(await db.select().from(pushSubscriptions)).toHaveLength(0);
  });
});

describe('POST /api/agent/items triggers push when added > 0', () => {
  const piece = (n: number) => ({
    id: `p${n}`, num: n, title: `Piece ${n}`, caption: `Caption ${n}`, kind: 'still' as const,
    media: 'm/p1.png', version: 1, created: new Date(rome('2026-12-21', '09:00')).toISOString(),
  });

  it('notifies after new drafts land', async () => {
    setVapid(true);
    await pushSubscribe(db, SUB);
    const send = vi.fn(async () => ({ statusCode: 201 }));
    setPushSender(send as never);
    const r = await body(await upsertItems(db, [piece(1), piece(2)]));
    expect(r).toMatchObject({ ok: true, added: 2 });
    expect(send).toHaveBeenCalledOnce();
    const payload = JSON.parse(String((send.mock.calls[0] as unknown as unknown[])[1]));
    expect(payload).toMatchObject({ title: 'New drafts ready', body: '2 new posts ready to swipe' });
  });

  it('does not notify when only versions update (added = 0)', async () => {
    setVapid(true);
    await pushSubscribe(db, SUB);
    const send = vi.fn(async () => ({ statusCode: 201 }));
    setPushSender(send as never);
    await upsertItems(db, [piece(1)]);
    expect(send).toHaveBeenCalledOnce();
    send.mockClear();
    const r = await body(await upsertItems(db, [piece(1)])); // same version
    expect(r.added).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('still upserts when VAPID is absent (push no-op)', async () => {
    setVapid(false);
    const send = vi.fn();
    setPushSender(send as never);
    const r = await body(await upsertItems(db, [piece(1)]));
    expect(r).toMatchObject({ ok: true, added: 1 });
    expect(send).not.toHaveBeenCalled();
  });

  it('still upserts when sendPush throws', async () => {
    setVapid(true);
    await pushSubscribe(db, SUB);
    setPushSender(async () => { throw new Error('network down'); });
    const r = await body(await upsertItems(db, [piece(3)]));
    expect(r).toMatchObject({ ok: true, added: 1 });
  });

  it('notifyNewDrafts wording for a single draft', async () => {
    setVapid(true);
    await pushSubscribe(db, SUB);
    const send = vi.fn(async () => ({ statusCode: 201 }));
    setPushSender(send as never);
    const r = await notifyNewDrafts(db, 1);
    expect(r.sent).toBe(1);
    expect(JSON.parse(String((send.mock.calls[0] as unknown as unknown[])[1])).body).toBe('1 new post ready to swipe');
  });
});
