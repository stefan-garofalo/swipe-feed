// X API v2 client for posting: chunked media upload (initialize / append / finalize / STATUS) and POST /2/tweets,
// authenticated with an OAuth 2.0 user access token (scopes tweet.write, media). See README "X API setup".
//
// Failures say whether a post may exist: `unknown` (the request may have reached X) is never retried by the
// publisher, everything else means nothing was created. A 401 means X refused the token before doing anything, so one
// retry with a refreshed token is safe, even for a post.
import { randomUUID } from "node:crypto";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import type * as Schema from "effect/Schema";
import type { ConfigMissing } from "../../platform/http/errors";
import { Fetcher } from "../http/fetcher";
import { XApiError, XMediaPending } from "./errors";
import type { XErrorKind, XNotConnected, XOAuthError, XTokenUnavailable } from "./errors";
import { decodeJson, ErrorBody, firstText, MediaBody, readBody, TweetBody } from "./schemas";
import type { ProcessingInfo } from "./schemas";

export type MediaCategory = "tweet_gif" | "tweet_image" | "tweet_video";

export interface CreateTweet {
  readonly inReplyTo?: string | null;
  readonly mediaIds?: readonly string[];
  readonly quoteTweetId?: string | null;
  readonly text: string;
}

export interface PostedTweet {
  readonly id: string;
  readonly text: string;
}

export interface MediaUpload {
  readonly contentType: string;
  readonly data: Uint8Array;
  /** Epoch ms; when X is still processing then, the upload fails with XMediaPending (default: 2 minutes). */
  readonly deadline?: number;
}

export interface MediaWait {
  readonly deadline?: number;
  readonly mediaId: string;
}

/** Why no access token could be had. Nothing reached X. */
export type XTokenFailure = ConfigMissing | XNotConnected | XOAuthError | XTokenUnavailable;
/** Every failure of a call to X. */
export type XCallFailure = XApiError | XTokenFailure;

export interface XApiClient {
  /** True for the X_DRY_RUN client: nothing reaches X, ids start with "dry-". */
  readonly dryRun: boolean;
  /** Fails with kind 'unknown' whenever the post may have been created; any other failure means it was not. */
  readonly createTweet: (tweet: CreateTweet) => Effect.Effect<PostedTweet, XCallFailure>;
  /** Uploads and waits for processing; XMediaPending (with the id) when processing outlasts the deadline. */
  readonly uploadMedia: (
    upload: MediaUpload,
  ) => Effect.Effect<string, XCallFailure | XMediaPending>;
  /** Waits for an already uploaded media id; false when X no longer knows it. */
  readonly waitMedia: (wait: MediaWait) => Effect.Effect<boolean, XCallFailure | XMediaPending>;
}

export class XApi extends Context.Service<XApi, XApiClient>()("swipe-feed/integrations/x/XApi") {}

export const categoryFor = (contentType: string): MediaCategory => {
  if (contentType.startsWith("video/")) {
    return "tweet_video";
  }
  return contentType === "image/gif" ? "tweet_gif" : "tweet_image";
};

/** Returns the user's access token; `force` asks for a refreshed one after X answered 401. */
export type TokenSource = (request: {
  readonly force: boolean;
}) => Effect.Effect<string, XTokenFailure>;

export interface XClientOptions {
  /** X_API_BASE (default https://api.x.com). */
  readonly baseUrl?: string;
  /** Upload segment size (default 4 MiB). */
  readonly chunkBytes?: number;
  readonly timeout?: Duration.Input;
  readonly token: TokenSource;
}

/** The v2 POST /2/tweets body. */
interface TweetRequest {
  readonly media?: { readonly media_ids: readonly string[] };
  readonly quote_tweet_id?: string;
  readonly reply?: { readonly in_reply_to_tweet_id: string };
  readonly text: string;
}

/** The v2 media initialize body. */
interface MediaInit {
  readonly media_category: MediaCategory;
  readonly media_type: string;
  readonly total_bytes: number;
}

type CallBody =
  | { readonly form: FormData }
  | { readonly json: MediaInit | TweetRequest }
  | { readonly none: true };

interface Call {
  readonly body: CallBody;
  /** A post: a failure after the request left may have created it. */
  readonly createsPost: boolean;
  readonly method: "GET" | "POST";
  readonly path: string;
}

type ProcessingState = "failed" | "in_progress" | "pending" | "succeeded";

interface Processing {
  readonly error: string;
  readonly state: ProcessingState;
  /** How long to wait before the next STATUS, in ms. */
  readonly wait: number;
}

/** Where a media upload stands: ready (or gone: `known` false), or still processing. */
type Verdict = Data.TaggedEnum<{
  Ready: { readonly known: boolean };
  Waiting: { readonly wait: number };
}>;
const Verdicts = Data.taggedEnum<Verdict>();

const CHUNK = 4 * 1024 * 1024;
const MEDIA_WAIT_MS = 120_000;
const RATE_LIMIT_FALLBACK_MS = 15 * 60_000;
const STATES: readonly ProcessingState[] = ["failed", "in_progress", "pending", "succeeded"];

const readError = readBody(ErrorBody, {});
const readMedia = readBody(MediaBody, {});
const readTweet = readBody(TweetBody, {});

/** Anything other than a known state keeps being polled, exactly like "pending". */
const stateOf = (value: string | undefined): ProcessingState =>
  STATES.find((state) => state === value) ?? "pending";

/** X's processing_info: none means the media is ready. */
const processingOf = (info: ProcessingInfo | undefined): Processing => {
  if (info === undefined) {
    return { error: "", state: "succeeded", wait: 0 };
  }
  const seconds = Number(info.check_after_secs ?? "");
  return {
    error: info.error?.message ?? "",
    state: stateOf(info.state),
    wait: Math.max(1, Number.isFinite(seconds) && seconds !== 0 ? seconds : 1) * 1000,
  };
};

const encodeBody = (body: CallBody) => {
  if ("json" in body) {
    return { payload: JSON.stringify(body.json), type: "application/json" };
  }
  return "form" in body
    ? { payload: body.form, type: undefined }
    : { payload: undefined, type: undefined };
};

/** Request headers: the content type only when there is a JSON body. */
const headersFor = (token: string, type: string | undefined): HeadersInit =>
  type === undefined
    ? { authorization: `Bearer ${token}` }
    : { authorization: `Bearer ${token}`, "content-type": type };

interface Answer {
  readonly call: Call;
  readonly json: Option.Option<Schema.Json>;
  readonly now: number;
  readonly response: Response;
  readonly text: string;
}

/** The failure for a non-2xx answer. */
const failureFor = ({ call, json, now, response, text }: Answer) => {
  const body = readError(json);
  const { status } = response;
  if (status === 401) {
    return new XApiError({
      kind: "definite",
      message: `X rejected the access token (401): ${firstText(body.detail, body.title, "unauthorized")}. Connect X again if this repeats.`,
      status,
    });
  }
  if (status === 403 && call.path.includes("media")) {
    return new XApiError({
      kind: "definite",
      message: `X refused the media upload (403): ${firstText(body.detail, body.title, "forbidden")}. The connection needs the media scope: tap Reconnect X.`,
      status,
    });
  }
  const detail = firstText(
    body.detail,
    body.errors?.[0]?.message,
    body.title,
    text.slice(0, 200),
    response.statusText,
  );
  if (status === 429) {
    const reset = Number(response.headers.get("x-rate-limit-reset"));
    return new XApiError({
      kind: "rate_limited",
      message: `X rate limit: ${detail}`,
      retryAt: Number.isFinite(reset) && reset > 0 ? reset * 1000 : now + RATE_LIMIT_FALLBACK_MS,
      status,
    });
  }
  const kind: XErrorKind = status >= 500 && call.createsPost ? "unknown" : "definite";
  return new XApiError({ kind, message: `X API ${status}: ${detail}`, status });
};

/** Each STATUS answer says how long to wait before the next one. */
const pollDelay = Schedule.forever.pipe(
  Schedule.setInputType<Verdict>(),
  Schedule.modifyDelay(({ input }) =>
    Effect.succeed(Duration.millis(Verdicts.$is("Waiting")(input) ? input.wait : 0)),
  ),
);

const verdict = (mediaId: string, processing: Processing | null, deadline: number) =>
  Effect.gen(function* () {
    if (processing === null) {
      return Verdicts.Ready({ known: false });
    }
    if (processing.state === "succeeded") {
      return Verdicts.Ready({ known: true });
    }
    if (processing.state === "failed") {
      return yield* new XApiError({
        kind: "definite",
        message: `X could not process the media: ${firstText(processing.error, "failed")}`,
      });
    }
    const now = yield* Clock.currentTimeMillis;
    if (now + processing.wait > deadline) {
      return yield* new XMediaPending({ mediaId, message: "X is still processing the video" });
    }
    return Verdicts.Waiting({ wait: processing.wait });
  });

const deadlineOr = (deadline: number | undefined) =>
  deadline === undefined
    ? Effect.map(Clock.currentTimeMillis, (now) => now + MEDIA_WAIT_MS)
    : Effect.succeed(deadline);

/** A client that talks to X with the user's token, over the app's Fetcher. */
export const makeXClient = Effect.fnUntraced(function* (options: XClientOptions) {
  const fetcher = yield* Fetcher;
  const base = (options.baseUrl ?? "https://api.x.com").replace(/\/$/u, "");
  const chunk = options.chunkBytes ?? CHUNK;
  const timeout = options.timeout ?? Duration.seconds(60);

  const send = (call: Call, force: boolean) =>
    Effect.gen(function* () {
      const token = yield* options.token({ force });
      const { payload, type } = encodeBody(call.body);
      return yield* fetcher
        .fetch({
          init: { body: payload, headers: headersFor(token, type), method: call.method },
          timeout,
          url: base + call.path,
        })
        .pipe(
          // We can't tell whether X received it. For a post that matters; for uploads and reads it doesn't.
          Effect.mapError(
            (failure) =>
              new XApiError({
                kind: call.createsPost ? "unknown" : "definite",
                message: `X API ${call.method} ${call.path}: ${failure.message}`,
              }),
          ),
        );
    });

  const request = Effect.fnUntraced(function* (call: Call) {
    const first = yield* send(call, false);
    const response = first.status === 401 ? yield* send(call, true) : first;
    const text = yield* Effect.tryPromise({
      // The response started, so X got the request: for a post, whether it was created is unknown.
      catch: (cause) =>
        new XApiError({
          kind: call.createsPost ? "unknown" : "definite",
          message: `X API ${call.method} ${call.path}: response cut off: ${cause instanceof Error ? cause.message : String(cause)}`,
          status: response.status,
        }),
      try: () => response.text(),
    });
    const json = text === "" ? Option.none() : decodeJson(text);
    if (response.ok) {
      return json;
    }
    const now = yield* Clock.currentTimeMillis;
    return yield* failureFor({ call, json, now, response, text });
  });

  const status = (mediaId: string) =>
    request({
      body: { none: true },
      createsPost: false,
      method: "GET",
      path: `/2/media/upload?command=STATUS&media_id=${encodeURIComponent(mediaId)}`,
    }).pipe(
      Effect.map((json): Processing | null => processingOf(readMedia(json).data?.processing_info)),
      Effect.catchIf(
        (failure) =>
          failure._tag === "XApiError" && (failure.status === 404 || failure.status === 400),
        () => Effect.succeed(null),
      ),
    );

  /** Polls STATUS, waiting as long as each answer asks, until the media is ready, gone or past the deadline. */
  const waitFor = Effect.fnUntraced(function* (
    mediaId: string,
    first: Processing | null,
    deadline: number,
  ) {
    const now = yield* verdict(mediaId, first, deadline);
    if (Verdicts.$is("Ready")(now)) {
      return now.known;
    }
    const last = yield* status(mediaId).pipe(
      Effect.flatMap((processing) => verdict(mediaId, processing, deadline)),
      Effect.delay(Duration.millis(now.wait)),
      Effect.repeat({ schedule: pollDelay, while: Verdicts.$is("Waiting") }),
    );
    return Verdicts.$is("Ready")(last) && last.known;
  });

  // Segments must reach X strictly in order, one at a time.
  const append = (mediaId: string, data: Uint8Array) => {
    const offsets = Array.from(
      { length: Math.ceil(data.byteLength / chunk) },
      (_, at) => at * chunk,
    );
    return Effect.forEach(
      offsets,
      (offset, segment) => {
        const form = new FormData();
        form.append("segment_index", String(segment));
        form.append(
          "media",
          new Blob([data.slice(offset, offset + chunk)], { type: "application/octet-stream" }),
          "chunk",
        );
        return request({
          body: { form },
          createsPost: false,
          method: "POST",
          path: `/2/media/upload/${encodeURIComponent(mediaId)}/append`,
        });
      },
      { discard: true },
    );
  };

  const createTweet = Effect.fn("XApi.createTweet")(function* (tweet: CreateTweet) {
    const mediaIds = tweet.mediaIds ?? [];
    const body: TweetRequest = {
      text: tweet.text,
      ...(mediaIds.length > 0 && { media: { media_ids: mediaIds } }),
      ...(tweet.quoteTweetId !== undefined &&
        tweet.quoteTweetId !== null &&
        tweet.quoteTweetId !== "" && { quote_tweet_id: tweet.quoteTweetId }),
      ...(tweet.inReplyTo !== undefined &&
        tweet.inReplyTo !== null &&
        tweet.inReplyTo !== "" && { reply: { in_reply_to_tweet_id: tweet.inReplyTo } }),
    };
    const json = yield* request({
      body: { json: body },
      createsPost: true,
      method: "POST",
      path: "/2/tweets",
    });
    const { data } = readTweet(json);
    const id = data?.id ?? "";
    // A 2xx without an id: something was probably created. Treat it as unknown so it is never sent again.
    if (id === "") {
      return yield* new XApiError({
        kind: "unknown",
        message: "X accepted the post but returned no id",
      });
    }
    return { id, text: data?.text ?? tweet.text };
  });

  const uploadMedia = Effect.fn("XApi.uploadMedia")(function* (upload: MediaUpload) {
    const deadline = yield* deadlineOr(upload.deadline);
    const init = yield* request({
      body: {
        json: {
          media_category: categoryFor(upload.contentType),
          media_type: upload.contentType,
          total_bytes: upload.data.byteLength,
        },
      },
      createsPost: false,
      method: "POST",
      path: "/2/media/upload/initialize",
    });
    const mediaId = readMedia(init).data?.id ?? "";
    if (mediaId === "") {
      return yield* new XApiError({
        kind: "definite",
        message: "X media initialize returned no id",
      });
    }
    yield* append(mediaId, upload.data);
    const finalized = yield* request({
      body: { none: true },
      createsPost: false,
      method: "POST",
      path: `/2/media/upload/${encodeURIComponent(mediaId)}/finalize`,
    });
    yield* waitFor(mediaId, processingOf(readMedia(finalized).data?.processing_info), deadline);
    return mediaId;
  });

  const waitMedia = Effect.fn("XApi.waitMedia")(function* (wait: MediaWait) {
    const deadline = yield* deadlineOr(wait.deadline);
    const first = yield* status(wait.mediaId);
    return yield* waitFor(wait.mediaId, first, deadline);
  });

  return XApi.of({ createTweet, dryRun: false, uploadMedia, waitMedia });
});

/** X_DRY_RUN=true: the whole pipeline runs, nothing reaches X. Ids start with "dry-". */
export const dryRunClient = XApi.of({
  createTweet: (tweet) =>
    Effect.gen(function* () {
      const id = `dry-${randomUUID()}`;
      yield* Effect.logInfo("x dry-run post").pipe(
        Effect.annotateLogs({ id, mediaIds: tweet.mediaIds ?? [], text: tweet.text }),
      );
      return { id, text: tweet.text };
    }),
  dryRun: true,
  uploadMedia: (upload) =>
    Effect.gen(function* () {
      const id = `dry-media-${randomUUID()}`;
      yield* Effect.logInfo("x dry-run upload").pipe(
        Effect.annotateLogs({ bytes: upload.data.byteLength, contentType: upload.contentType, id }),
      );
      return id;
    }),
  waitMedia: () => Effect.succeed(true),
});

export const layerDryRun = Layer.succeed(XApi, dryRunClient);
