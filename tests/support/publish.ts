// Publishing tests: a fake X client and Blob store behind the real XApi / BlobStore interfaces, the owner's actions
// as the Convex functions the routes and the phone call, and a runner for the publisher's operations.
import { setTimeout as wait } from "node:timers/promises";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { Json } from "../../convex/lib/json";
import { BlobStore } from "@/server/integrations/blob/store";
import { XApi } from "@/server/integrations/x/client";
import type { CreateTweet, XCallFailure } from "@/server/integrations/x/client";
import { SERVER_SECRET, runWith } from "./app";
import type { TestApp, TestConvex, TestServices } from "./app";
import { cfgOf } from "./convex";

/** A stand-in for X that records what was posted and uploaded, with hooks to fail or interleave calls. */
export interface FakeX {
  /** Runs after a post went out (it is recorded already). */
  afterPost?: (tweet: CreateTweet) => Promise<void>;
  /** Runs before a post is sent; an owner action here lands "during the API call". */
  beforePost?: (tweet: CreateTweet) => Promise<void>;
  /** Runs before each upload (1-based count); an owner action here lands "while media uploads". */
  beforeUpload?: (count: number) => Promise<void>;
  delayMs: number;
  /** The next posts fail with these, in order. */
  fail: XCallFailure[];
  failUpload: XCallFailure[];
  /** The upload with this 1-based call number fails with `failure`. */
  failUploadCall?: { readonly call: number; readonly failure: XCallFailure };
  readonly layer: Layer.Layer<XApi>;
  readonly posts: CreateTweet[];
  readonly uploads: string[];
}

export const fakeX = (): FakeX => {
  let uploaded = 0;
  let uploadCalls = 0;
  const x: FakeX = {
    delayMs: 0,
    fail: [],
    failUpload: [],
    layer: Layer.sync(XApi, () =>
      XApi.of({
        createTweet: (tweet) =>
          Effect.gen(function* () {
            if (x.delayMs > 0) {
              yield* Effect.promise(() => wait(x.delayMs));
            }
            const before = x.beforePost;
            if (before !== undefined) {
              yield* Effect.promise(() => before(tweet));
            }
            const failure = x.fail.shift();
            if (failure !== undefined) {
              return yield* failure;
            }
            x.posts.push(tweet);
            const posted = { id: String(9000 + x.posts.length), text: tweet.text };
            const after = x.afterPost;
            if (after !== undefined) {
              yield* Effect.promise(() => after(tweet));
            }
            return posted;
          }),
        dryRun: false,
        uploadMedia: (upload) =>
          Effect.gen(function* () {
            uploadCalls += 1;
            const count = uploadCalls;
            const hook = x.beforeUpload;
            if (hook !== undefined) {
              yield* Effect.promise(() => hook(count));
            }
            const failure =
              x.failUploadCall?.call === count ? x.failUploadCall.failure : x.failUpload.shift();
            if (failure !== undefined) {
              return yield* failure;
            }
            x.uploads.push(upload.contentType);
            uploaded += 1;
            return `media${uploaded}`;
          }),
        waitMedia: () => Effect.succeed(true),
      }),
    ),
    posts: [],
    uploads: [],
  };
  return x;
};

/** Blob with every draft's media present: three bytes, typed by the key's extension. */
export const fakeBlob = Layer.succeed(
  BlobStore,
  BlobStore.of({
    access: "private",
    clientToken: () => Effect.die(new Error("not used by the publisher")),
    connected: Effect.void,
    get: () => Effect.die(new Error("not used by the publisher")),
    handleUpload: () => Effect.die(new Error("not used by the publisher")),
    head: () => Effect.die(new Error("not used by the publisher")),
    read: (key) =>
      Effect.succeed({
        contentType: key.endsWith(".mp4") ? "video/mp4" : "image/png",
        data: new Uint8Array([1, 2, 3]),
      }),
  }),
);

/** Runs a publishing program against the test app with this X client and the fake Blob. */
export const runPublishing =
  (app: TestApp, x: Layer.Layer<XApi>) =>
  <A, E>(program: Effect.Effect<A, E, BlobStore | TestServices | XApi>) =>
    runWith(app)(program.pipe(Effect.provide(Layer.merge(x, fakeBlob))));

/** What the owner's actions answer: an accepted result or a `{ error, status }` refusal (same type for all three). */
type OwnerResult = FunctionReturnType<typeof api.feed.decide>;

/** The fields tests read from an owner action's answer, plus `status` (200, or the refusal's status). */
const Answer = Schema.Struct({
  duplicate: Schema.optionalKey(Schema.Boolean),
  error: Schema.optionalKey(Schema.String),
  of: Schema.optionalKey(Schema.Finite),
  ok: Schema.optionalKey(Schema.Boolean),
  relay: Schema.optionalKey(Schema.Boolean),
  requestId: Schema.optionalKey(Schema.String),
  runAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  status: Schema.optionalKey(Schema.Finite),
  stopped: Schema.optionalKey(Schema.Boolean),
  thread: Schema.optionalKey(Schema.Struct({ threadId: Schema.String })),
  up: Schema.optionalKey(Schema.Finite),
  when: Schema.optionalKey(Schema.String),
});

const decodeAnswer = Schema.decodeUnknownSync(Answer);

/** An owner action's answer the way the HTTP route answered it: the result with its status. */
export const answer = (result: OwnerResult) => {
  const decoded = decodeAnswer(result);
  return { ...decoded, status: decoded.error === undefined ? 200 : (decoded.status ?? 400) };
};

/** The decided request's id (fails the test when the action was refused). */
export const requestIdOf = (result: ReturnType<typeof answer>) => {
  if (result.requestId === undefined) {
    throw new Error(`no request id in ${JSON.stringify(result)}`);
  }
  return result.requestId;
};

/** POST /api/decide (and owner.decide): approve, edit or skip a card. */
export const decide = async (t: TestConvex, body: Json) =>
  answer(await t.mutation(api.feed.decide, { body, cfg: cfgOf(), secret: SERVER_SECRET }));

/** POST /api/thread (and owner.threadAction). */
export const threadAct = async (t: TestConvex, body: Json) =>
  answer(await t.mutation(api.threads.act, { body, cfg: cfgOf(), secret: SERVER_SECRET }));

/** POST /api/request (and owner.requestAction): cancel (Undo), retry, reschedule, hand-off actions. */
export const requestAction = async (
  t: TestConvex,
  action: string,
  id: string,
  scheduleAt?: string,
) => {
  const args =
    scheduleAt === undefined
      ? { action, cfg: cfgOf(), id, secret: SERVER_SECRET }
      : { action, cfg: cfgOf(), id, scheduleAt, secret: SERVER_SECRET };
  return answer(await t.mutation(api.requests.action, args));
};

/** The swipe feed's cards. */
export const cards = (t: TestConvex) => t.query(api.feed.cards, { secret: SERVER_SECRET });

/** The value, or a failed test naming what was missing. */
export const must = <T>(value: T | null | undefined, message: string): T => {
  if (value === null || value === undefined) {
    throw new Error(message);
  }
  return value;
};

export const requestRow = (t: TestConvex, id: string) =>
  t.run((ctx) =>
    ctx.db
      .query("requests")
      .withIndex("byId", (q) => q.eq("id", id))
      .unique(),
  );
