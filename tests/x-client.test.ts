import { describe, expect, it } from 'vitest';
import { createDryRunClient, createXClient, XApiError, XMediaPending } from '@/lib/x/client';
import { quoteTweetId, quoteUrl, xLength } from '@/lib/x/text';

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };
function mockFetch(handler: (c: Call) => { status?: number; json?: unknown; headers?: Record<string, string> } | Error) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const c: Call = { method: init.method!, url, headers: init.headers as Record<string, string>, body: init.body };
    calls.push(c);
    const r = handler(c);
    if (r instanceof Error) throw r;
    return new Response(r.json === undefined ? null : JSON.stringify(r.json), { status: r.status ?? 200, headers: r.headers });
  }) as unknown as typeof fetch;
  return { f, calls };
}
const client = (f: typeof fetch, extra = {}) => createXClient({ token: async () => 'user-token', fetch: f, sleep: async () => {}, ...extra });

describe('X API v2 client', () => {
  it('posts text, quote and reply with the right v2 body', async () => {
    const { f, calls } = mockFetch(() => ({ status: 201, json: { data: { id: '1871', text: 'hi' } } }));
    const x = client(f);
    expect(await x.createTweet({ text: 'hi' })).toEqual({ id: '1871', text: 'hi' });
    await x.createTweet({ text: 'q', quoteTweetId: '42', mediaIds: ['m1'] });
    await x.createTweet({ text: 'r', inReplyTo: '1871' });
    expect(calls.map(c => [c.method, c.url])).toEqual(Array(3).fill(['POST', 'https://api.x.com/2/tweets']));
    expect(JSON.parse(calls[0].body as string)).toEqual({ text: 'hi' });
    expect(JSON.parse(calls[1].body as string)).toEqual({ text: 'q', media: { media_ids: ['m1'] }, quote_tweet_id: '42' });
    expect(JSON.parse(calls[2].body as string)).toEqual({ text: 'r', reply: { in_reply_to_tweet_id: '1871' } });
    expect(calls[0].headers.authorization).toBe('Bearer user-token');
    expect(calls[0].headers['content-type']).toBe('application/json');
  });

  it('uploads a video in chunks, then polls STATUS until it succeeds', async () => {
    let polls = 0;
    const { f, calls } = mockFetch(c => {
      if (c.url.endsWith('/2/media/upload/initialize')) return { json: { data: { id: 'M1', media_key: '7_M1', expires_after_secs: 86400 } } };
      if (c.url.includes('/append')) return { status: 204 };
      if (c.url.endsWith('/finalize')) return { json: { data: { id: 'M1', processing_info: { state: 'pending', check_after_secs: 1 } } } };
      if (c.url.includes('command=STATUS')) return { json: { data: { id: 'M1', processing_info: ++polls < 3 ? { state: 'in_progress', check_after_secs: 2 } : { state: 'succeeded' } } } };
      return { status: 404 };
    });
    const x = client(f, { chunkBytes: 4 });
    const id = await x.uploadMedia(new Uint8Array(10), 'video/mp4');
    expect(id).toBe('M1');
    const init = JSON.parse(calls[0].body as string);
    expect(init).toEqual({ media_type: 'video/mp4', total_bytes: 10, media_category: 'tweet_video' });
    const appends = calls.filter(c => c.url.includes('/append'));
    expect(appends.map(c => (c.body as FormData).get('segment_index'))).toEqual(['0', '1', '2']);
    expect(((appends[2].body as FormData).get('media') as Blob).size).toBe(2);
    expect(calls.filter(c => c.url.includes('STATUS')).length).toBe(3);
    expect(calls.find(c => c.url.includes('STATUS'))!.method).toBe('GET');
  });

  it('images skip polling when finalize has no processing_info', async () => {
    const { f, calls } = mockFetch(c => c.url.endsWith('/initialize') ? { json: { data: { id: 'I1' } } } : c.url.endsWith('/finalize') ? { json: { data: { id: 'I1' } } } : { status: 204 });
    expect(await client(f).uploadMedia(new Uint8Array(3), 'image/png')).toBe('I1');
    expect(JSON.parse(calls[0].body as string).media_category).toBe('tweet_image');
    expect(calls.some(c => c.url.includes('STATUS'))).toBe(false);
  });

  it('hands back the media id when processing outlasts the deadline', async () => {
    const { f } = mockFetch(c => c.url.endsWith('/initialize') ? { json: { data: { id: 'V9' } } } : c.url.endsWith('/finalize') ? { json: { data: { id: 'V9', processing_info: { state: 'in_progress', check_after_secs: 60 } } } } : { status: 204 });
    const e = await client(f, { now: () => 0 }).uploadMedia(new Uint8Array(3), 'video/mp4', { deadline: 10_000 }).catch(x => x);
    expect(e).toBeInstanceOf(XMediaPending);
    expect(e.mediaId).toBe('V9');
  });

  it('classifies failures so a post is never retried blind', async () => {
    const net = await client(mockFetch(() => new Error('socket hang up')).f).createTweet({ text: 'x' }).catch(e => e);
    expect(net).toBeInstanceOf(XApiError); expect(net.kind).toBe('unknown');
    const s5 = await client(mockFetch(() => ({ status: 503, json: { title: 'Service Unavailable' } })).f).createTweet({ text: 'x' }).catch(e => e);
    expect(s5.kind).toBe('unknown');
    const dup = await client(mockFetch(() => ({ status: 403, json: { detail: 'You are not allowed to create a Tweet with duplicate content.' } })).f).createTweet({ text: 'x' }).catch(e => e);
    expect(dup.kind).toBe('definite'); expect(dup.status).toBe(403); expect(dup.message).toContain('duplicate content');
    const rl = await client(mockFetch(() => ({ status: 429, json: { title: 'Too Many Requests' }, headers: { 'x-rate-limit-reset': '1900000000' } })).f).createTweet({ text: 'x' }).catch(e => e);
    expect(rl.kind).toBe('rate_limited'); expect(rl.retryAt).toBe(1900000000 * 1000);
    const upNet = await client(mockFetch(() => new Error('ECONNRESET')).f).uploadMedia(new Uint8Array(1), 'image/png').catch(e => e);
    expect(upNet.kind).toBe('definite'); // nothing is posted by an upload
    const noId = await client(mockFetch(() => ({ status: 201, json: { data: {} } })).f).createTweet({ text: 'x' }).catch(e => e);
    expect(noId.kind).toBe('unknown');
  });

  it('uses the user Bearer token on media upload too', async () => {
    const { f, calls } = mockFetch(c => c.url.endsWith('/initialize') ? { json: { data: { id: 'I1' } } } : c.url.endsWith('/finalize') ? { json: { data: { id: 'I1' } } } : { status: 204 });
    await client(f).uploadMedia(new Uint8Array(3), 'image/png');
    expect(calls.map(c => c.headers.authorization)).toEqual(Array(calls.length).fill('Bearer user-token'));
    expect(calls[0].url).toBe('https://api.x.com/2/media/upload/initialize');
  });

  it('a 401 gets one retry with a refreshed token, then fails as definite', async () => {
    const asked: boolean[] = [];
    const token = async ({ force = false } = {}) => { asked.push(force); return force ? 'new-token' : 'old-token'; };
    const ok = mockFetch(c => c.headers.authorization === 'Bearer old-token' ? { status: 401, json: { title: 'Unauthorized' } } : { status: 201, json: { data: { id: '7', text: 'x' } } });
    expect((await createXClient({ token, fetch: ok.f }).createTweet({ text: 'x' })).id).toBe('7');
    expect(asked).toEqual([false, true]);
    expect(ok.calls.map(c => c.headers.authorization)).toEqual(['Bearer old-token', 'Bearer new-token']);
    const dead = mockFetch(() => ({ status: 401, json: { title: 'Unauthorized' } }));
    const e = await createXClient({ token, fetch: dead.f }).createTweet({ text: 'x' }).catch(x => x);
    expect(e.kind).toBe('definite'); expect(e.status).toBe(401); expect(dead.calls).toHaveLength(2);
  });

  it('a 403 on media upload says the media scope is missing and to reconnect', async () => {
    const e = await client(mockFetch(() => ({ status: 403, json: { title: 'Forbidden' } })).f).uploadMedia(new Uint8Array(1), 'image/png').catch(x => x);
    expect(e.message).toMatch(/media scope/);
    expect(e.message).toMatch(/Reconnect X/);
  });

  it('PNG image upload uses tweet_image and initialize/append/finalize', async () => {
    const { f, calls } = mockFetch(c => {
      if (c.url.endsWith('/2/media/upload/initialize')) return { json: { data: { id: 'PNG1' } } };
      if (c.url.includes('/append')) return { status: 204 };
      if (c.url.endsWith('/finalize')) return { json: { data: { id: 'PNG1' } } };
      return { status: 404 };
    });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(await client(f).uploadMedia(png, 'image/png')).toBe('PNG1');
    expect(JSON.parse(calls[0].body as string)).toEqual({ media_type: 'image/png', total_bytes: 8, media_category: 'tweet_image' });
    expect(calls.map(c => c.url)).toEqual([
      'https://api.x.com/2/media/upload/initialize',
      'https://api.x.com/2/media/upload/PNG1/append',
      'https://api.x.com/2/media/upload/PNG1/finalize',
    ]);
    expect(calls.every(c => c.headers.authorization === 'Bearer user-token')).toBe(true);
  });

  it('dry run never calls fetch', async () => {
    const x = createDryRunClient();
    expect(x.dryRun).toBe(true);
    expect((await x.createTweet({ text: 'hello' })).id).toMatch(/^dry-/);
    expect(await x.uploadMedia(new Uint8Array(2), 'image/png')).toMatch(/^dry-media-/);
  });
});

describe('text rules', () => {
  it('extracts quote ids from x.com and twitter.com links', () => {
    expect(quoteTweetId('https://x.com/EffectTS_/status/1869999999999999999?s=20')).toBe('1869999999999999999');
    expect(quoteUrl('https://twitter.com/someone/status/123/photo/1')).toBe('https://x.com/someone/status/123');
    expect(quoteUrl('https://evil.com/x.com/a/status/1')).toBeNull();
    expect(quoteTweetId('javascript:alert(1)')).toBeNull();
  });
  it('counts like X: URLs are 23, emoji 2, CJK 2', () => {
    expect(xLength('hello')).toBe(5);
    expect(xLength('see https://effect.website/docs/a/very/long/path/indeed')).toBe(4 + 23);
    expect(xLength('🚀')).toBe(2);
    expect(xLength('👩‍💻')).toBe(2);
    expect(xLength('日本')).toBe(4);
    expect(xLength('é')).toBe(1);
  });
});
