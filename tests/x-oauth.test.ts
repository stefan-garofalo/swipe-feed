import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { DB } from '@/lib/db';
import { kv, requests } from '@/lib/db/schema';
import { clock } from '@/lib/clock';
import { authorizeUrl, hasMediaUploadScope, MEDIA_UPLOAD_SCOPE, pkcePair, SCOPES } from '@/lib/x/oauth2';
import { connectionStatus, getAccessToken, saveConnection, seal, unseal, XNotConnected } from '@/lib/x/token-store';
import { finishConnect, startConnect } from '@/lib/x/connect';
import { createXClient } from '@/lib/x/client';
import { decide, upsertItems } from '@/lib/feed/items';
import { publishDue } from '@/lib/publish/publisher';
import { testDb } from './helpers';

const ENV = { SESSION_SECRET: 's'.repeat(40), X_CLIENT_ID: 'client-id', X_CLIENT_SECRET: 'client-secret', X_HANDLE: 'stefangarofalo', X_REDIRECT_URI: '' };
const saved: Record<string, string | undefined> = {};
let db: DB;

type Call = { url: string; method: string; headers: Record<string, string>; body: string };
/** A fake X: token endpoint and /2/users/me. Each refresh rotates both tokens; an old refresh token is rejected. */
function fakeX(opts: { username?: string; scope?: string; refreshDelayMs?: number } = {}) {
  const calls: Call[] = [];
  let n = 0, liveRefresh = 'refresh-0';
  const f = (async (url: string, init: RequestInit) => {
    const c: Call = { url, method: init.method || 'GET', headers: init.headers as Record<string, string>, body: String(init.body ?? '') };
    calls.push(c);
    const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/2/oauth2/token')) {
      const form = new URLSearchParams(c.body);
      if (form.get('grant_type') === 'authorization_code') return ok({ token_type: 'bearer', expires_in: 7200, access_token: 'access-0', refresh_token: 'refresh-0', scope: opts.scope ?? SCOPES.join(' ') });
      if (opts.refreshDelayMs) await new Promise(r => setTimeout(r, opts.refreshDelayMs));
      if (form.get('refresh_token') !== liveRefresh) return new Response(JSON.stringify({ error: 'invalid_request', error_description: 'Value passed for the token was invalid.' }), { status: 400 });
      n++; liveRefresh = `refresh-${n}`;
      return ok({ token_type: 'bearer', expires_in: 7200, access_token: `access-${n}`, refresh_token: liveRefresh, scope: SCOPES.join(' ') });
    }
    if (url.endsWith('/2/users/me')) return ok({ data: { id: '42', username: opts.username ?? 'stefangarofalo', name: 'Stefan' } });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls, refreshes: () => n };
}

async function connect(x = fakeX()) {
  const req = new Request('https://feed.example.com/api/x/connect');
  const s = await startConnect(db, req);
  if ('error' in s) throw new Error(s.error);
  const u = new URL(s.url!);
  const r = await finishConnect(db, new URLSearchParams({ code: 'the-code', state: u.searchParams.get('state')! }), { fetch: x.f });
  return { u, r, x };
}

beforeEach(async () => {
  for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
  clock.set(Date.parse('2026-12-21T10:00:00Z'));
  db = await testDb();
});
afterEach(() => { clock.reset(); for (const k of Object.keys(ENV)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

describe('PKCE and the authorize URL', () => {
  it('matches the RFC 7636 example', () => {
    expect(pkcePair('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk').challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(pkcePair().verifier).toMatch(/^[\w-]{43}$/);
  });
  it('asks for the posting scopes with S256, including canonical media', () => {
    const u = new URL(authorizeUrl({ clientId: 'cid', redirectUri: 'https://a.b/api/x/callback', state: 'st', challenge: 'ch' }));
    expect(u.origin + u.pathname).toBe('https://x.com/i/oauth2/authorize');
    expect(SCOPES).toEqual(['tweet.read', 'tweet.write', 'users.read', 'media', 'offline.access']);
    expect(MEDIA_UPLOAD_SCOPE).toBe('media');
    expect(Object.fromEntries(u.searchParams)).toEqual({ response_type: 'code', client_id: 'cid', redirect_uri: 'https://a.b/api/x/callback', scope: 'tweet.read tweet.write users.read media offline.access', state: 'st', code_challenge: 'ch', code_challenge_method: 'S256' });
  });
  it('treats media and legacy media.write as upload-capable', () => {
    expect(hasMediaUploadScope(['tweet.read', 'media'])).toBe(true);
    expect(hasMediaUploadScope('tweet.write media.write offline.access')).toBe(true);
    expect(hasMediaUploadScope(['tweet.read', 'tweet.write', 'users.read', 'offline.access'])).toBe(false);
    expect(hasMediaUploadScope('')).toBe(false);
  });
  it('seals tokens so the database never holds them in plain text', () => {
    const s = seal('secret-token');
    expect(s).not.toContain('secret-token'); expect(unseal(s)).toBe('secret-token');
  });
});

describe('Connect X', () => {
  it('exchanges the code with Basic auth and the verifier, then stores the account', async () => {
    const { u, r, x } = await connect();
    expect(r).toEqual({ username: 'stefangarofalo' });
    expect(u.searchParams.get('redirect_uri')).toBe('https://feed.example.com/api/x/callback');
    const tok = x.calls.find(c => c.url.endsWith('/2/oauth2/token'))!;
    expect(tok.headers.authorization).toBe('Basic ' + Buffer.from('client-id:client-secret').toString('base64'));
    const form = new URLSearchParams(tok.body);
    expect(form.get('grant_type')).toBe('authorization_code'); expect(form.get('code')).toBe('the-code');
    expect(form.get('redirect_uri')).toBe('https://feed.example.com/api/x/callback');
    expect(pkcePair(form.get('code_verifier')!).challenge).toBe(u.searchParams.get('code_challenge'));
    expect(x.calls.find(c => c.url.endsWith('/2/users/me'))!.headers.authorization).toBe('Bearer access-0');
    const st = await connectionStatus(db);
    expect(st).toMatchObject({ connected: true, username: 'stefangarofalo', canUploadMedia: true, canRefresh: true });
    const [row] = await db.select().from(kv).where(eq(kv.k, 'x_oauth'));
    expect(JSON.stringify(row.v)).not.toContain('access-0');
    expect(await getAccessToken(db)).toBe('access-0');
  });
  it('a state can be used once, and only for 10 minutes', async () => {
    const s = await startConnect(db, new Request('https://feed.example.com/api/x/connect'));
    const state = new URL((s as { url: string }).url).searchParams.get('state')!;
    clock.advance(11 * 60_000);
    expect(await finishConnect(db, new URLSearchParams({ code: 'c', state }), { fetch: fakeX().f })).toMatchObject({ error: expect.stringMatching(/expired/) });
    const again = await connect();
    expect(again.r).toEqual({ username: 'stefangarofalo' });
    expect(await finishConnect(db, new URLSearchParams({ code: 'c', state: again.u.searchParams.get('state')! }), { fetch: fakeX().f })).toMatchObject({ error: expect.stringMatching(/already used/) });
  });
  it('refuses a different X account than X_HANDLE, and a cancelled consent', async () => {
    const { r } = await connect(fakeX({ username: 'someone_else' }));
    expect(r).toMatchObject({ error: expect.stringMatching(/as @someone_else/) });
    expect((await connectionStatus(db)).connected).toBe(false);
    expect(await finishConnect(db, new URLSearchParams({ error: 'access_denied', state: 'x' }))).toEqual({ error: 'You cancelled on X' });
  });
  it('uses X_REDIRECT_URI when set', async () => {
    process.env.X_REDIRECT_URI = 'https://stefan.example/api/x/callback';
    const s = await startConnect(db, new Request('https://preview-123.vercel.app/api/x/connect'));
    expect(new URL((s as { url: string }).url).searchParams.get('redirect_uri')).toBe('https://stefan.example/api/x/callback');
  });
  it('refuses a token that lacks the media upload scope', async () => {
    const { r } = await connect(fakeX({ scope: 'tweet.read tweet.write users.read offline.access' }));
    expect(r).toMatchObject({ error: expect.stringMatching(/media/) });
    expect((await connectionStatus(db)).connected).toBe(false);
  });
  it('canUploadMedia is true for media and for legacy media.write tokens', async () => {
    await saveConnection(db, { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600e3, scope: 'tweet.read tweet.write users.read media offline.access' }, { id: '1', username: 'stefangarofalo' });
    expect((await connectionStatus(db)).canUploadMedia).toBe(true);
    await saveConnection(db, { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600e3, scope: 'tweet.read tweet.write users.read media.write offline.access' }, { id: '1', username: 'stefangarofalo' });
    expect((await connectionStatus(db)).canUploadMedia).toBe(true);
    await saveConnection(db, { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600e3, scope: 'tweet.read tweet.write users.read offline.access' }, { id: '1', username: 'stefangarofalo' });
    expect((await connectionStatus(db)).canUploadMedia).toBe(false);
  });
  it('stores the scope X returns (media), even when authorize asked for media.write historically', async () => {
    // Live X tokens echo the canonical `media` scope after consent.
    const { r } = await connect(fakeX({ scope: 'offline.access tweet.write media users.read tweet.read' }));
    expect(r).toEqual({ username: 'stefangarofalo' });
    const st = await connectionStatus(db);
    expect(st.scopes).toEqual(expect.arrayContaining(['media', 'tweet.write']));
    expect(st.canUploadMedia).toBe(true);
  });
});

describe('token refresh', () => {
  it('refreshes 5 minutes before expiry and stores the rotated tokens', async () => {
    const { x } = await connect();
    clock.advance(2 * 3600e3 - 4 * 60_000);
    expect(await getAccessToken(db, { http: { fetch: x.f } })).toBe('access-1');
    expect(await getAccessToken(db, { http: { fetch: x.f } })).toBe('access-1');
    expect(x.refreshes()).toBe(1);
    clock.advance(2 * 3600e3);
    expect(await getAccessToken(db, { http: { fetch: x.f } })).toBe('access-2'); // used refresh-1, the rotated one
  });
  it('concurrent runs refresh once and all get the new token', async () => {
    const { x } = await connect(fakeX({ refreshDelayMs: 30 }));
    clock.advance(3 * 3600e3);
    const got = await Promise.all([1, 2, 3, 4].map(() => getAccessToken(db, { http: { fetch: x.f } })));
    expect(got).toEqual(['access-1', 'access-1', 'access-1', 'access-1']);
    expect(x.refreshes()).toBe(1);
  });
  it('force refreshes after a 401 even while the token looks fresh', async () => {
    const { x } = await connect();
    expect(await getAccessToken(db, { force: true, http: { fetch: x.f } })).toBe('access-1');
  });
  it('a revoked refresh token marks the account for reconnecting', async () => {
    const { x } = await connect();
    await db.update(kv).set({ v: { ...((await db.select().from(kv).where(eq(kv.k, 'x_oauth')))[0].v as object), refresh: seal('stale') } }).where(eq(kv.k, 'x_oauth'));
    clock.advance(3 * 3600e3);
    const e = await getAccessToken(db, { http: { fetch: x.f } }).catch(z => z);
    expect(e).toBeInstanceOf(XNotConnected);
    const st = await connectionStatus(db);
    expect(st.connected).toBe(false); expect(st.needsReconnect).toMatch(/invalid/);
    expect(st.username).toBe('stefangarofalo');
  });
  it('nothing connected is XNotConnected', async () => {
    expect(await getAccessToken(db).catch(e => e)).toBeInstanceOf(XNotConnected);
  });
});

describe('publishing with OAuth 2.0', () => {
  it('posts with the connected Bearer token; with no account it waits without spending attempts', async () => {
    await upsertItems(db, [{ id: 'p1', num: 1, caption: 'hello', kind: 'text', version: 1 }]);
    const r = await (await decide(db, { id: 'p1', action: 'post', caption: 'hello', when: 'now' })).json();
    clock.advance(31_000);
    const posts: Call[] = [];
    const api = (async (url: string, init: RequestInit) => { posts.push({ url, method: init.method!, headers: init.headers as Record<string, string>, body: String(init.body) }); return new Response(JSON.stringify({ data: { id: '1900', text: 'hello' } }), { status: 201 }); }) as unknown as typeof fetch;
    const x = createXClient({ token: ({ force } = {}) => getAccessToken(db, { force }), fetch: api });
    const deps = { db, x, readMedia: async () => ({ data: new Uint8Array(), contentType: 'image/png' }), handle: 'stefangarofalo' };

    await publishDue(deps);
    let q = (await db.select().from(requests).where(eq(requests.id, r.requestId)))[0];
    expect(q.status).toBe('queued'); expect(q.result).toMatch(/Connect X/); expect(q.attempts).toBe(0);
    expect(posts).toHaveLength(0);

    await saveConnection(db, { accessToken: 'live-token', refreshToken: 'r', expiresAt: Date.now() + 3600e3 * 100, scope: SCOPES.join(' ') }, { id: '42', username: 'stefangarofalo' });
    clock.advance(5 * 60_000 + 1);
    await publishDue(deps);
    q = (await db.select().from(requests).where(eq(requests.id, r.requestId)))[0];
    expect(q.status).toBe('posted');
    expect(posts[0].url).toBe('https://api.x.com/2/tweets'); expect(posts[0].headers.authorization).toBe('Bearer live-token');
  });
});
