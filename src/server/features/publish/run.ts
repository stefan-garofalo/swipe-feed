// One claimed request on its way to X: the database steps around every X call, and how a failure is settled. Every
// step that must be atomic is one Convex mutation (convex/publisher.ts); the rules that keep a post from going out
// twice live here and in publisher.ts:
//  - commit  right before each API call, one mutation checks the request is still ours and live (Undo is a mutation
//            too) and inserts xPosts(requestId, partIndex) as 'pending'. That pair is unique, so no run can send the
//            same part again. Outcomes: 'posted' (with the id) or 'unknown'.
//  - unknown an API call that may have reached X (timeout, network error, 5xx) is never retried automatically: the
//            request fails with "Check X before retrying". The owner's Retry is the only way to send it again.
//  - caption the same caption from another request in the last 14 days is not posted again (the Oct 30 lesson).
import { createHash } from "node:crypto";
import { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { BlobStore } from "../../integrations/blob/store";
import type { BlobUnreadable } from "../../integrations/blob/errors";
import { ConvexBackend } from "../../integrations/convex/backend";
import { XApi } from "../../integrations/x/client";
import type { CreateTweet, XCallFailure } from "../../integrations/x/client";
import type { XMediaPending } from "../../integrations/x/errors";
import { tweetUrl } from "../../integrations/x/text";
import { AppConfig, convexCfg } from "../../platform/config/app-config";
import type { ConfigMissing } from "../../platform/http/errors";
import type { Outcome } from "./contract";
import type { StepFailed } from "./errors";

/** A request this run claimed (with its lock token). */
export type ClaimedRequest = NonNullable<FunctionReturnType<typeof api.publisher.claim>>;

export interface Run {
  /** Epoch ms by which the run must stop starting new X calls. */
  readonly deadline: number;
  readonly request: ClaimedRequest;
  /** The lock token the claim stored; every step re-checks it. */
  readonly token: string;
}

/** Every expected way a step of the run can fail. */
export type RunFailure = BlobUnreadable | StepFailed | XCallFailure | XMediaPending;

export interface PostedPart {
  readonly id: string;
  readonly url: string | null;
}

/** Same key the old agent ledger and analytics/lib/from_feed.py use. */
export const captionHash = (caption: string) =>
  createHash("sha256")
    .update(caption.replaceAll(/\s+/gu, " ").trim().slice(0, 200).toLowerCase())
    .digest("hex")
    .slice(0, 24);

const BACKOFF_MIN = [2, 5, 15, 30, 60, 120];
const MAX_ATTEMPTS = BACKOFF_MIN.length + 1;
const DEDUPE_MS = 14 * 86_400_000;
const MEDIA_RECHECK_MS = 30_000;
const NOT_CONNECTED_WAIT_MS = 5 * 60_000;
/** A run stops starting new parts or requests this long before its deadline. */
export const SAFETY_MS = 20_000;

const hhmm = (at: number) => `${new Date(at).toISOString().slice(11, 16)} UTC`;

/** The database steps of one run, bound to its request, lock token and the run's services. */
export const runSteps = Effect.fnUntraced(function* (run: Run) {
  const backend = yield* ConvexBackend;
  const x = yield* XApi;
  const blob = yield* BlobStore;
  const settings = yield* AppConfig;
  const { id } = run.request;
  const { token } = run;

  const fail = (message: string): Effect.Effect<Outcome, ConfigMissing> =>
    backend.mutation(api.publisher.fail, { id, message, token });

  const requeue = (
    at: number,
    message: string,
    refund = false,
  ): Effect.Effect<Outcome, ConfigMissing> =>
    backend.mutation(api.publisher.requeue, { at, id, message, refund, token });

  /** Recorded even if Undo landed in the last moment: it is on X, so the app must say so. */
  const finish = (
    tweetId: string,
    url: string | null,
    result: string,
  ): Effect.Effect<Outcome, ConfigMissing> =>
    backend.mutation(api.publisher.finish, { cfg: convexCfg(settings), id, result, tweetId, url });

  const progress = (result: string) =>
    backend.mutation(api.publisher.progress, { id, result, token });

  const existing = (partIndex: number) =>
    backend.query(api.publisher.existing, { partIndex, requestId: id });

  const sameCaption = (text: string) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      backend.query(api.publisher.sameCaption, {
        dry: x.dryRun,
        hash: captionHash(text),
        requestId: id,
        since: now - DEDUPE_MS,
      }),
    );

  /** The commit point. After this answers 'go', Undo is refused and this part is never sent again by any run. */
  const commit = (part: {
    readonly index: number;
    readonly label: string;
    readonly num: number | null;
    readonly text: string;
  }) =>
    backend.mutation(api.publisher.commit, {
      dry: x.dryRun,
      hash: captionHash(part.text),
      label: part.label,
      num: part.num,
      partIndex: part.index,
      requestId: id,
      token,
    });

  /**
   * Sends one committed part. Only the client can tell that a call may have reached X, and it says so with kind
   * 'unknown'; anything else (X refused it, no token, a failure before the request left) means nothing went out, so
   * the ledger row goes and a retry is allowed.
   */
  const send = (partIndex: number, tweet: CreateTweet) =>
    x.createTweet(tweet).pipe(
      Effect.tapError((failure) =>
        backend.mutation(api.publisher.sendFailed, {
          error: failure.message,
          partIndex,
          requestId: id,
          unknown: failure._tag === "XApiError" && failure.kind === "unknown",
        }),
      ),
      Effect.flatMap((posted) => {
        const url = x.dryRun ? null : tweetUrl(posted.id, settings.xHandle);
        return backend
          .mutation(api.publisher.sent, { partIndex, requestId: id, tweetId: posted.id, url })
          .pipe(Effect.as<PostedPart>({ id: posted.id, url }));
      }),
    );

  /** The X media id for a stored key: the saved upload when X still has it, else a fresh upload. */
  const mediaIdFor = Effect.fnUntraced(function* (key: string, saved: string | null) {
    if (saved !== null) {
      const ready = yield* x.waitMedia({ deadline: run.deadline, mediaId: saved }).pipe(
        Effect.catchIf(
          (failure) => failure._tag !== "XMediaPending",
          () => Effect.succeed(false),
        ),
      );
      if (ready) {
        return saved;
      }
    }
    const stored = yield* backend.query(api.publisher.mediaType, { key });
    const media = yield* blob.read(key);
    return yield* x.uploadMedia({
      contentType: stored ?? media.contentType,
      data: media.data,
      deadline: run.deadline,
    });
  });

  /** X is still processing a video: save its id (by `save`) and look again in 30 s, without using up an attempt. */
  const waitForMedia = (save: Effect.Effect<void, ConfigMissing>) =>
    Effect.gen(function* () {
      yield* save;
      const now = yield* Clock.currentTimeMillis;
      return yield* requeue(
        now + MEDIA_RECHECK_MS,
        "X is still processing the video, checking again shortly",
        true,
      );
    });

  /** Settles a failed run: wait for Connect X, fail an unknown outcome, retry a transient error with backoff. */
  const settle = (failure: RunFailure, prefix: string) =>
    Effect.gen(function* () {
      const message = failure.message.slice(0, 400);
      const now = yield* Clock.currentTimeMillis;
      // No usable X connection: nothing was sent. Wait for Connect X without using up attempts.
      if (failure._tag === "XNotConnected") {
        return yield* requeue(now + NOT_CONNECTED_WAIT_MS, `${prefix}${message}`, true);
      }
      if (failure._tag === "XApiError" && failure.kind === "unknown") {
        return yield* fail(`${prefix}Check X before retrying: ${message}`);
      }
      // Transient: network trouble before anything was sent, X 5xx on upload, rate limits, Blob hiccups.
      // Permanent: X said no (4xx).
      const transient =
        failure._tag !== "XApiError" ||
        failure.kind === "rate_limited" ||
        failure.status === undefined ||
        failure.status >= 500;
      const { attempts } = run.request;
      if (transient && attempts < MAX_ATTEMPTS) {
        const retryAt = failure._tag === "XApiError" ? (failure.retryAt ?? 0) : 0;
        const at =
          retryAt === 0 ? now + (BACKOFF_MIN[Math.max(0, attempts - 1)] ?? 120) * 60_000 : retryAt;
        return yield* requeue(
          at,
          `${prefix}Not posted yet, retrying at ${hhmm(at)} (attempt ${attempts + 1}): ${message}`,
        );
      }
      return yield* fail(`${prefix}${message}`);
    });

  return {
    backend,
    commit,
    dryRun: x.dryRun,
    existing,
    fail,
    finish,
    mediaIdFor,
    progress,
    requeue,
    sameCaption,
    send,
    settle,
    waitForMedia,
  };
});

export type RunSteps = Effect.Success<ReturnType<typeof runSteps>>;
