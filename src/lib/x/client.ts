// X API v2 client for posting: chunked media upload (initialize / append / finalize / STATUS) and POST /2/tweets,
// authenticated with an OAuth 2.0 user access token (scopes tweet.write, media). See README "X API setup".
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import { field, isList, parseJson } from "../json";
import type { Json } from "../json";
import { XMediaPendingError } from "./media-pending";

export { XMediaPendingError as XMediaPending } from "./media-pending";

export type MediaCategory = "tweet_image" | "tweet_gif" | "tweet_video";
export interface CreateTweet {
  text: string;
  mediaIds?: string[];
  quoteTweetId?: string | null;
  inReplyTo?: string | null;
}
export type ProcessingState = "pending" | "in_progress" | "succeeded" | "failed";

export interface XApi {
  readonly dryRun: boolean;
  /** Uploads and waits for processing. Throws XMediaPending (with the id) if processing outlasts `deadline`. */
  uploadMedia: (
    data: Uint8Array,
    contentType: string,
    opts?: { deadline?: number },
  ) => Promise<string>;
  /** Waits for an already uploaded media id. Returns false if X no longer knows it or processing failed. */
  waitMedia: (mediaId: string, opts?: { deadline?: number }) => Promise<boolean>;
  /** Must throw XApiError with kind 'unknown' whenever the post may have been created; any other error means it was not. */
  createTweet: (t: CreateTweet) => Promise<{ id: string; text: string }>;
}

/**
 * definite: X did not create anything (4xx, or failed before the request was sent). Safe to retry.
 * unknown: the request may have reached X (network error, timeout, 5xx). Never retried automatically.
 * rate_limited: 429; not created; retry after `retryAt`.
 */
export type XErrorKind = "definite" | "unknown" | "rate_limited";
export class XApiError extends Error {
  readonly kind: XErrorKind;
  readonly status?: number;
  readonly retryAt?: number;
  /** The parsed JSON body X answered with, when there was one. */
  readonly body?: Json | null;

  constructor(
    message: string,
    kind: XErrorKind,
    status?: number,
    retryAt?: number,
    body?: Json | null,
  ) {
    super(message);
    this.name = "XApiError";
    this.kind = kind;
    this.status = status;
    this.retryAt = retryAt;
    this.body = body;
  }
}

export const categoryFor = (contentType: string): MediaCategory => {
  if (contentType.startsWith("video/")) {
    return "tweet_video";
  }
  return contentType === "image/gif" ? "tweet_gif" : "tweet_image";
};

type Fetch = typeof fetch;
/** Returns the user's access token; `force` asks for a refreshed one after X answered 401. */
export type TokenSource = (opts?: { force?: boolean }) => Promise<string>;
export interface XClientOptions {
  token: TokenSource;
  fetch?: Fetch;
  baseUrl?: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  chunkBytes?: number;
  timeoutMs?: number;
}

/** The v2 POST /2/tweets body. */
interface TweetBody {
  text: string;
  media?: { media_ids: string[] };
  quote_tweet_id?: string;
  reply?: { in_reply_to_tweet_id: string };
}
/** The v2 media initialize body. */
interface MediaInit {
  media_category: MediaCategory;
  media_type: string;
  total_bytes: number;
}
interface CallBody {
  json?: TweetBody | MediaInit;
  form?: FormData;
}
interface CallOptions {
  createsPost?: boolean;
}
interface Processing {
  state: ProcessingState;
  wait: number;
  error?: Json;
}

const CHUNK = 4 * 1024 * 1024;
const PROCESSING_STATES: readonly ProcessingState[] = [
  "pending",
  "in_progress",
  "succeeded",
  "failed",
];

/** The message of a thrown value, as `(error as Error).message` reads it for every Error. */
const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** The response body as JSON, or null when it is empty or not JSON. */
const bodyJson = (text: string): Json | null => {
  try {
    return text ? parseJson(text) : null;
  } catch {
    return null;
  }
};

/** Anything other than a known state keeps being polled, exactly like "pending". */
const stateOf = (value: Json | undefined): ProcessingState =>
  PROCESSING_STATES.find((state) => state === value) ?? "pending";

/** X's processing_info: none means the media is ready. */
const processingOf = (info: Json | undefined): Processing => {
  if (!info) {
    return { state: "succeeded", wait: 0 };
  }
  return {
    error: field(field(info, "error"), "message"),
    state: stateOf(field(info, "state")),
    wait: Math.max(1, Number(field(info, "check_after_secs")) || 1) * 1000,
  };
};

/** The most specific human-readable reason in an X error body. */
const detailOf = (json: Json | null, text: string, res: Response) => {
  const errors = field(json, "errors");
  const first = isList(errors) ? errors[0] : undefined;
  return String(
    field(json, "detail") ||
      field(first, "message") ||
      field(json, "title") ||
      text.slice(0, 200) ||
      res.statusText,
  );
};

interface Failure {
  path: string;
  res: Response;
  text: string;
  json: Json | null;
  createsPost: boolean;
  now: () => number;
}

/** The error for a non-2xx answer. */
const failureFor = ({ path, res, text, json, createsPost, now }: Failure) => {
  if (res.status === 401) {
    return new XApiError(
      `X rejected the access token (401): ${String(field(json, "detail") || field(json, "title") || "unauthorized")}. Connect X again if this repeats.`,
      "definite",
      401,
      undefined,
      json,
    );
  }
  if (res.status === 403 && /media/u.test(path)) {
    return new XApiError(
      `X refused the media upload (403): ${String(field(json, "detail") || field(json, "title") || "forbidden")}. The connection needs the media scope: tap Reconnect X.`,
      "definite",
      403,
      undefined,
      json,
    );
  }
  const detail = detailOf(json, text, res);
  if (res.status === 429) {
    const reset = Number(res.headers.get("x-rate-limit-reset"));
    return new XApiError(
      `X rate limit: ${detail}`,
      "rate_limited",
      429,
      Number.isFinite(reset) && reset > 0 ? reset * 1000 : now() + 15 * 60_000,
      json,
    );
  }
  const kind: XErrorKind = res.status >= 500 && createsPost ? "unknown" : "definite";
  return new XApiError(`X API ${res.status}: ${detail}`, kind, res.status, undefined, json);
};

/** Request headers: the content type only when there is a body. */
const headersFor = (authorization: string, type: string | undefined): Record<string, string> =>
  type ? { authorization, "content-type": type } : { authorization };

export const createXClient = (o: XClientOptions): XApi => {
  const f = o.fetch ?? fetch;
  const base = (o.baseUrl ?? "https://api.x.com").replace(/\/$/u, "");
  const sleep =
    o.sleep ??
    (async (ms: number) => {
      await delay(ms);
    });
  const now = o.now ?? Date.now;
  const chunk = o.chunkBytes ?? CHUNK;
  const timeoutMs = o.timeoutMs ?? 60_000;

  interface Send {
    url: string;
    method: "GET" | "POST";
    path: string;
    payload: BodyInit | undefined;
    type: string | undefined;
    createsPost: boolean;
    attempt: number;
  }

  // A 401 means X rejected the token before doing anything, so one retry with a refreshed token is safe, even for a post.
  const send = async (s: Send): Promise<Response> => {
    const token = await o.token({ force: s.attempt > 0 });
    const headers = headersFor(`Bearer ${token}`, s.type);
    let res: Response;
    try {
      res = await f(s.url, {
        body: s.payload,
        headers,
        method: s.method,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      // We can't tell whether X received it. For a post that matters; for uploads and reads it doesn't.
      throw new XApiError(
        `X API ${s.method} ${s.path}: ${messageOf(error)}`,
        s.createsPost ? "unknown" : "definite",
      );
    }
    if (res.status === 401 && s.attempt < 1) {
      return send({ ...s, attempt: s.attempt + 1 });
    }
    return res;
  };

  const call = async (
    method: "GET" | "POST",
    path: string,
    body?: CallBody,
    { createsPost = false }: CallOptions = {},
  ): Promise<Json | null> => {
    let payload: BodyInit | undefined;
    let type: string | undefined;
    if (body?.json !== undefined) {
      type = "application/json";
      payload = JSON.stringify(body.json);
    } else if (body?.form) {
      payload = body.form;
    }
    const res = await send({
      attempt: 0,
      createsPost,
      method,
      path,
      payload,
      type,
      url: base + path,
    });
    let text: string;
    try {
      text = await res.text();
    } catch (error) {
      // The response started, so X got the request: for a post, whether it was created is unknown.
      throw new XApiError(
        `X API ${method} ${path}: response cut off: ${messageOf(error)}`,
        createsPost ? "unknown" : "definite",
        res.status,
      );
    }
    const json = bodyJson(text);
    if (res.ok) {
      return json;
    }
    throw failureFor({ createsPost, json, now, path, res, text });
  };

  const status = async (id: string): Promise<Processing | null> => {
    try {
      const j = await call(
        "GET",
        `/2/media/upload?command=STATUS&media_id=${encodeURIComponent(id)}`,
      );
      return processingOf(field(field(j, "data"), "processing_info"));
    } catch (error) {
      if (error instanceof XApiError && (error.status === 404 || error.status === 400)) {
        return null;
      }
      throw error;
    }
  };

  // Polling is sequential by nature: each STATUS answer says how long to wait before the next one.
  const waitFor = async (id: string, p: Processing | null, deadline: number): Promise<boolean> => {
    if (!p) {
      return false;
    }
    if (p.state === "succeeded") {
      return true;
    }
    if (p.state === "failed") {
      throw new XApiError(
        `X could not process the media: ${String(p.error || "failed")}`,
        "definite",
      );
    }
    if (now() + p.wait > deadline) {
      throw new XMediaPendingError(id);
    }
    await sleep(p.wait);
    const next = await status(id);
    return waitFor(id, next, deadline);
  };

  // Segments must reach X strictly in order, one at a time.
  const append = async (id: string, data: Uint8Array, offset: number, segment: number) => {
    if (offset >= data.byteLength) {
      return;
    }
    const form = new FormData();
    form.append("segment_index", String(segment));
    form.append(
      "media",
      new Blob([data.slice(offset, offset + chunk)], { type: "application/octet-stream" }),
      "chunk",
    );
    await call("POST", `/2/media/upload/${encodeURIComponent(id)}/append`, { form });
    await append(id, data, offset + chunk, segment + 1);
  };

  return {
    async createTweet(t) {
      const body: TweetBody = { text: t.text };
      if (t.mediaIds?.length) {
        body.media = { media_ids: t.mediaIds };
      }
      if (t.quoteTweetId) {
        body.quote_tweet_id = t.quoteTweetId;
      }
      if (t.inReplyTo) {
        body.reply = { in_reply_to_tweet_id: t.inReplyTo };
      }
      const j = await call("POST", "/2/tweets", { json: body }, { createsPost: true });
      const data = field(j, "data");
      const id = field(data, "id");
      // A 2xx without an id: something was probably created. Treat it as unknown so it is never sent again.
      if (!id) {
        throw new XApiError(
          "X accepted the post but returned no id",
          "unknown",
          undefined,
          undefined,
          j,
        );
      }
      return { id: String(id), text: String(field(data, "text") ?? t.text) };
    },
    dryRun: false,
    async uploadMedia(data, contentType, { deadline = now() + 120_000 } = {}) {
      const category = categoryFor(contentType);
      const init = await call("POST", "/2/media/upload/initialize", {
        json: { media_category: category, media_type: contentType, total_bytes: data.byteLength },
      });
      const rawId = field(field(init, "data"), "id");
      if (!rawId) {
        throw new XApiError(
          "X media initialize returned no id",
          "definite",
          undefined,
          undefined,
          init,
        );
      }
      const id = String(rawId);
      await append(id, data, 0, 0);
      const fin = await call("POST", `/2/media/upload/${encodeURIComponent(id)}/finalize`);
      await waitFor(id, processingOf(field(field(fin, "data"), "processing_info")), deadline);
      return id;
    },
    async waitMedia(mediaId, { deadline = now() + 120_000 } = {}) {
      const first = await status(mediaId);
      return waitFor(mediaId, first, deadline);
    },
  };
};

/** What the dry-run client logs for each call. */
export type DryRunEntry =
  | (CreateTweet & { id: string })
  | { bytes: number; contentType: string; id: string };

/** X_DRY_RUN=true: the whole pipeline runs, nothing reaches X. Ids start with "dry-". */
export const createDryRunClient = (log?: (m: string, d?: DryRunEntry) => void): XApi => ({
  createTweet: (t) => {
    const id = `dry-${randomUUID()}`;
    log?.("dry-run post", { id, ...t });
    return Promise.resolve({ id, text: t.text });
  },
  dryRun: true,
  uploadMedia: (data, contentType) => {
    const id = `dry-media-${randomUUID()}`;
    log?.("dry-run upload", { bytes: data.byteLength, contentType, id });
    return Promise.resolve(id);
  },
  waitMedia: () => Promise.resolve(true),
});
