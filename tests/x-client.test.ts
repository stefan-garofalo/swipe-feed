import { describe, expect, it } from 'vitest';
import { authorizationHeader, pct, sign, signatureBase } from '@/lib/x/oauth1';
import { createDryRunClient, createXClient, XApiError, XMediaPending } from '@/lib/x/client';
import { quoteTweetId, quoteUrl, xLength } from '@/lib/x/text';

// The worked example from X's "Creating a signature" docs.
const DOC = {
  consumerKey: 'xvz1evFS4wEEPTGEFPHBog', consumerSecret: 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw',
  token: '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb', tokenSecret: 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE',
};

describe('OAuth 1.0a', () => {
  it('matches the signature in the X docs example', () => {
    const base = signatureBase('POST', 'https://api.twitter.com/1.1/statuses/update.json?include_entities=true', [
      ['status', 'Hello Ladies + Gentlemen, a signed OAuth request!'],
      ['oauth_consumer_key', DOC.consumerKey], ['oauth_nonce', 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg'],
      ['oauth_signature_method', 'HMAC-SHA1'], ['oauth_timestamp', '1318622958'], ['oauth_token', DOC.token], ['oauth_version', '1.0'],
    ]);
    expect(base.startsWith('POST&https%3A%2F%2Fapi.twitter.com%2F1.1%2Fstatuses%2Fupdate.json&include_entities%3Dtrue%26oauth_consumer_key')).toBe(true);
    expect(sign(base, DOC.consumerSecret, DOC.tokenSecret)).toBe('hCtSmYh+iHYCEqBWrE7C7hYmtUk=');
  });
  it('builds the header with every oauth field, percent-encoded', () => {
    const h = authorizationHeader('POST', 'https://api.twitter.com/1.1/statuses/update.json?include_entities=true', DOC, {
      formParams: [['status', 'Hello Ladies + Gentlemen, a signed OAuth request!']], nonce: 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg', timestamp: 1318622958,
    });
    expect(h).toContain('oauth_signature="hCtSmYh%2BiHYCEqBWrE7C7hYmtUk%3D"');
    expect(h).toMatch(/^OAuth oauth_consumer_key="xvz1evFS4wEEPTGEFPHBog", oauth_nonce=/);
  });
  it('encodes the RFC 3986 reserved characters encodeURIComponent misses', () => { expect(pct("a!*'()b")).toBe('a%21%2A%27%28%29b'); });
});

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
const client = (f: typeof fetch, extra = {}) => createXClient({ credentials: DOC, fetch: f, sleep: async () => {}, ...extra });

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
    expect(calls[0].headers.authorization).toMatch(/^OAuth .*oauth_signature="/);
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
