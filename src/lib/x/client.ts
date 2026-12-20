// X API v2 client for posting: chunked media upload (initialize / append / finalize / STATUS) and POST /2/tweets,
// authenticated with an OAuth 2.0 user access token (scopes tweet.write, media.write). See README "X API setup".
import { randomUUID } from 'node:crypto';

export type MediaCategory = 'tweet_image' | 'tweet_gif' | 'tweet_video';
export type CreateTweet = { text: string; mediaIds?: string[]; quoteTweetId?: string | null; inReplyTo?: string | null };
export type ProcessingState = 'pending' | 'in_progress' | 'succeeded' | 'failed';

export interface XApi {
  readonly dryRun: boolean;
  /** Uploads and waits for processing. Throws XMediaPending (with the id) if processing outlasts `deadline`. */
  uploadMedia(data: Uint8Array, contentType: string, opts?: { deadline?: number }): Promise<string>;
  /** Waits for an already uploaded media id. Returns false if X no longer knows it or processing failed. */
  waitMedia(mediaId: string, opts?: { deadline?: number }): Promise<boolean>;
  /** Must throw XApiError with kind 'unknown' whenever the post may have been created; any other error means it was not. */
  createTweet(t: CreateTweet): Promise<{ id: string; text: string }>;
}

/**
 * definite: X did not create anything (4xx, or failed before the request was sent). Safe to retry.
 * unknown: the request may have reached X (network error, timeout, 5xx). Never retried automatically.
 * rate_limited: 429; not created; retry after `retryAt`.
 */
export type XErrorKind = 'definite' | 'unknown' | 'rate_limited';
export class XApiError extends Error {
  constructor(message: string, readonly kind: XErrorKind, readonly status?: number, readonly retryAt?: number, readonly body?: unknown) { super(message); }
}
export class XMediaPending extends Error {
  constructor(readonly mediaId: string) { super('X is still processing the video'); }
}

export const categoryFor = (contentType: string): MediaCategory =>
  contentType.startsWith('video/') ? 'tweet_video' : contentType === 'image/gif' ? 'tweet_gif' : 'tweet_image';

type Fetch = typeof fetch;
/** Returns the user's access token; `force` asks for a refreshed one after X answered 401. */
export type TokenSource = (opts?: { force?: boolean }) => Promise<string>;
export type XClientOptions = {
  token: TokenSource;
  fetch?: Fetch;
  baseUrl?: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  chunkBytes?: number;
  timeoutMs?: number;
};

const CHUNK = 4 * 1024 * 1024;

export function createXClient(o: XClientOptions): XApi {
  const f = o.fetch ?? fetch, base = (o.baseUrl ?? 'https://api.x.com').replace(/\/$/, '');
  const sleep = o.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
  const now = o.now ?? Date.now, chunk = o.chunkBytes ?? CHUNK, timeoutMs = o.timeoutMs ?? 60_000;

  async function call(method: 'GET' | 'POST', path: string, body?: { json?: unknown; form?: FormData }, { createsPost = false } = {}) {
    const url = base + path;
    let payload: BodyInit | undefined, type: string | undefined;
    if (body?.json !== undefined) { type = 'application/json'; payload = JSON.stringify(body.json); }
    else if (body?.form) payload = body.form;
    let res: Response | undefined;
    // A 401 means X rejected the token before doing anything, so one retry with a refreshed token is safe, even for a post.
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await o.token({ force: attempt > 0 });
      const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...(type ? { 'content-type': type } : {}) };
      try {
        res = await f(url, { method, headers, body: payload, signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) {
        // We can't tell whether X received it. For a post that matters; for uploads and reads it doesn't.
        throw new XApiError(`X API ${method} ${path}: ${(e as Error).message}`, createsPost ? 'unknown' : 'definite');
      }
      if (res.status !== 401) break;
    }
    res = res!;
    let text: string;
    try { text = await res.text(); } catch (e) {
      // The response started, so X got the request: for a post, whether it was created is unknown.
      throw new XApiError(`X API ${method} ${path}: response cut off: ${(e as Error).message}`, createsPost ? 'unknown' : 'definite', res.status);
    }
    let json: any = null; try { json = text ? JSON.parse(text) : null; } catch {}
    if (res.ok) return json;
    if (res.status === 401) throw new XApiError(`X rejected the access token (401): ${json?.detail || json?.title || 'unauthorized'}. Connect X again if this repeats.`, 'definite', 401, undefined, json);
    if (res.status === 403 && /media/.test(path)) throw new XApiError(`X refused the media upload (403): ${json?.detail || json?.title || 'forbidden'}. The connection needs the media.write scope: tap Connect X again.`, 'definite', 403, undefined, json);
    const detail = json?.detail || json?.errors?.[0]?.message || json?.title || text.slice(0, 200) || res.statusText;
    if (res.status === 429) {
      const reset = Number(res.headers.get('x-rate-limit-reset'));
      throw new XApiError(`X rate limit: ${detail}`, 'rate_limited', 429, Number.isFinite(reset) && reset > 0 ? reset * 1000 : now() + 15 * 60_000, json);
    }
    const kind: XErrorKind = res.status >= 500 && createsPost ? 'unknown' : 'definite';
    throw new XApiError(`X API ${res.status}: ${detail}`, kind, res.status, undefined, json);
  }

  async function status(id: string): Promise<{ state: ProcessingState; wait: number; error?: string } | null> {
    try {
      const j = await call('GET', `/2/media/upload?command=STATUS&media_id=${encodeURIComponent(id)}`);
      const p = j?.data?.processing_info;
      if (!p) return { state: 'succeeded', wait: 0 };
      return { state: p.state, wait: Math.max(1, Number(p.check_after_secs) || 1) * 1000, error: p.error?.message };
    } catch (e) {
      if (e instanceof XApiError && (e.status === 404 || e.status === 400)) return null;
      throw e;
    }
  }

  async function waitFor(id: string, first: { state: ProcessingState; wait: number; error?: string } | null, deadline: number) {
    let p = first;
    for (;;) {
      if (!p) return false;
      if (p.state === 'succeeded') return true;
      if (p.state === 'failed') throw new XApiError(`X could not process the media: ${p.error || 'failed'}`, 'definite');
      if (now() + p.wait > deadline) throw new XMediaPending(id);
      await sleep(p.wait);
      p = await status(id);
    }
  }

  return {
    dryRun: false,
    async uploadMedia(data, contentType, { deadline = now() + 120_000 } = {}) {
      const category = categoryFor(contentType);
      const init = await call('POST', '/2/media/upload/initialize', { json: { media_type: contentType, total_bytes: data.byteLength, media_category: category } });
      const id: string | undefined = init?.data?.id;
      if (!id) throw new XApiError('X media initialize returned no id', 'definite', undefined, undefined, init);
      for (let i = 0, seg = 0; i < data.byteLength; i += chunk, seg++) {
        const form = new FormData();
        form.append('segment_index', String(seg));
        form.append('media', new Blob([data.subarray(i, i + chunk) as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), 'chunk');
        await call('POST', `/2/media/upload/${encodeURIComponent(id)}/append`, { form });
      }
      const fin = await call('POST', `/2/media/upload/${encodeURIComponent(id)}/finalize`);
      const p = fin?.data?.processing_info;
      await waitFor(id, p ? { state: p.state, wait: Math.max(1, Number(p.check_after_secs) || 1) * 1000, error: p.error?.message } : { state: 'succeeded', wait: 0 }, deadline);
      return id;
    },
    async waitMedia(mediaId, { deadline = now() + 120_000 } = {}) {
      return waitFor(mediaId, await status(mediaId), deadline);
    },
    async createTweet(t) {
      const body: Record<string, unknown> = { text: t.text };
      if (t.mediaIds?.length) body.media = { media_ids: t.mediaIds };
      if (t.quoteTweetId) body.quote_tweet_id = t.quoteTweetId;
      if (t.inReplyTo) body.reply = { in_reply_to_tweet_id: t.inReplyTo };
      const j = await call('POST', '/2/tweets', { json: body }, { createsPost: true });
      const id = j?.data?.id;
      // A 2xx without an id: something was probably created. Treat it as unknown so it is never sent again.
      if (!id) throw new XApiError('X accepted the post but returned no id', 'unknown', undefined, undefined, j);
      return { id: String(id), text: String(j.data.text ?? t.text) };
    },
  };
}

/** X_DRY_RUN=true: the whole pipeline runs, nothing reaches X. Ids start with "dry-". */
export function createDryRunClient(log: (m: string, d?: unknown) => void = () => {}): XApi {
  return {
    dryRun: true,
    async uploadMedia(data, contentType) { const id = 'dry-media-' + randomUUID(); log('dry-run upload', { id, bytes: data.byteLength, contentType }); return id; },
    async waitMedia() { return true; },
    async createTweet(t) { const id = 'dry-' + randomUUID(); log('dry-run post', { id, ...t }); return { id, text: t.text }; },
  };
}

