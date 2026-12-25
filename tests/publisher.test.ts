import * as Effect from "effect/Effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import type { Json } from "../convex/lib/json";
import { followUp, followUpResult } from "@/server/features/publish/follow-up";
import { publishDue, sweepStale } from "@/server/features/publish/publisher";
import { followUpRoute } from "@/server/features/publish/routes";
import type { BlobStore } from "@/server/integrations/blob/store";
import type { XApi } from "@/server/integrations/x/client";
import { BackgroundQueue } from "@/server/platform/effect/background-queue";
import type { PublishDue } from "@/server/features/publish/publisher";
import { layerDryRun } from "@/server/integrations/x/client";
import { XApiError } from "@/server/integrations/x/errors";
import { AGENT_TOKEN, fakeServer, SERVER_SECRET, testApp } from "./support/app";
import type { TestApp, TestConvex, TestServices } from "./support/app";
import { addMedia, cfgOf, clock, rome, rows } from "./support/convex";
import {
  answer,
  cards,
  decide,
  fakeX,
  must,
  requestAction,
  requestIdOf,
  requestRow,
  runPublishing,
  threadAct,
} from "./support/publish";
import type { FakeX } from "./support/publish";
import { ownerRequest } from "./support/push";
import { instantSleeps, jsonBody } from "./support/x";

let app: TestApp;
let t: TestConvex;
let x: FakeX;

const seed = async (n = 3) => {
  await addMedia(t, ...Array.from({ length: n }, (_, k) => `m/p${k + 1}.png`));
  const result = answer(
    await t.mutation(api.feed.upsert, {
      items: Array.from({ length: n }, (_, k) => ({
        alts: [`Alt ${k + 1}`],
        aspect: 1,
        batch: "b1",
        caption: `Caption ${k + 1}`,
        id: `p${k + 1}`,
        kind: "still",
        media: `m/p${k + 1}.png`,
        num: k + 1,
        title: `Piece ${k + 1}`,
        version: 1,
      })),
      secret: SERVER_SECRET,
    }),
  );
  expect(result.status).toBe(200);
};

/** Convex time only moves forward, so a test that starts earlier than beforeEach gets a fresh deployment at that time. */
const startAt = async (at: number) => {
  clock.set(at);
  app = testApp();
  ({ t } = app);
  await seed();
};

const publish = (options?: PublishDue) => runPublishing(app, x.layer)(publishDue(options));
const sweep = () => runPublishing(app, x.layer)(sweepStale);

const req = async (id: string) => must(await requestRow(t, id), `no request ${id}`);
const decisionOf = async (itemId: string) => {
  const decisions = await rows(t, "decisions");
  return must(
    decisions.find((d) => d.itemId === itemId),
    `no decision for ${itemId}`,
  );
};
const threadOf = async (id: string) => {
  const threads = await rows(t, "threads");
  return must(
    threads.find((th) => th.id === id),
    `no thread ${id}`,
  );
};
const post = (id: string, extra: Readonly<Record<string, Json>> = {}) =>
  decide(t, { action: "post", caption: `Caption for ${id}`, id, when: "now", ...extra });
const due = () => {
  clock.advance(31_000);
};
/** The outcome of the first request a publish run handled. */
const outcomeOf = async (run: ReturnType<typeof publish>) => {
  const [first] = await run;
  return first?.outcome;
};
const cancel = (id: string) => requestAction(t, "cancel", id);
const retry = (id: string) => requestAction(t, "retry", id);

/** Force failed state as if the old API path 403'd before quote hand-off (#29). */
const failQuote = (convex: TestConvex, rid: string) =>
  convex.run(async (ctx) => {
    const row = await ctx.db
      .query("requests")
      .withIndex("byId", (q) => q.eq("id", rid))
      .unique();
    if (row === null) {
      throw new Error("missing request");
    }
    await ctx.db.patch(row._id, {
      result: "You can only reply to or quote posts where you are mentioned or are the author.",
      status: "failed",
    });
    const decision = await ctx.db
      .query("decisions")
      .withIndex("byRequest", (q) => q.eq("requestId", rid))
      .unique();
    if (decision !== null) {
      await ctx.db.patch(decision._id, { status: "failed" });
    }
  });

/** Post now, wait out the hold and run the publisher once. */
const postNowAndPublish = async () => {
  const r = await post("p1");
  due();
  await publish();
  return requestIdOf(r);
};

/** Post now, then the X call ends in an unknown outcome (the post may be on X). */
const failWithUnknownOutcome = async () => {
  const r = await post("p1");
  due();
  x.fail = [new XApiError({ kind: "unknown", message: "X API POST /2/tweets: socket hang up" })];
  await publish();
  return requestIdOf(r);
};

/** A different request with the same caption as p1, published once its hold is over. */
const repostSameCaption = async () => {
  const again = await post("p2", { caption: "Caption for p1" });
  clock.advance(31_000);
  await publish();
  return requestIdOf(again);
};

/** A three-part thread from p1, a text-only part and p2, sent with Post now. */
const makeThread = async () => {
  const made = await threadAct(t, { action: "make", itemIds: ["p1", "p2"] });
  const tid = must(made.thread, "no thread made").threadId;
  const parts = [
    { itemId: "p1", text: "one" },
    { itemId: null, text: "two (text only)" },
    { itemId: "p2", text: "three" },
  ];
  const posted = await threadAct(t, { action: "post", id: tid, parts, when: "now" });
  return { rid: requestIdOf(posted), tid };
};

/**
 * Runs a due thread where a cancel lands while part 1 is being sent (refused) and another while part 3's media
 * uploads (stops the rest), then puts the fake X back.
 */
const cancelBetweenParts = async (rid: string) => {
  let refused = 0;
  let stop: ReturnType<typeof answer> | null = null;
  x.beforePost = async (tweet) => {
    if (tweet.text === "one") {
      const answered = await cancel(rid);
      refused = answered.status;
    }
  };
  x.beforeUpload = async (count) => {
    if (count === 2) {
      stop = await cancel(rid);
    }
  };
  const outcome = await outcomeOf(publish());
  delete x.beforePost;
  delete x.beforeUpload;
  return { outcome, refused, stop };
};

/** Schedules the work, then runs it the way next/server after() would, with the hold's sleep returning at once. */
const followAndDrain = <A, E>(schedule: Effect.Effect<A, E, BlobStore | TestServices | XApi>) =>
  runPublishing(
    app,
    x.layer,
  )(
    Effect.gen(function* () {
      const value = yield* schedule;
      const queue = yield* BackgroundQueue;
      const drained = yield* queue.drain;
      return { drained, value };
    }).pipe(Effect.provide(instantSleeps)),
  );

describe("publisher", () => {
  beforeEach(async () => {
    clock.set(rome("2026-12-21", "15:10"));
    app = testApp();
    ({ t } = app);
    x = fakeX();
    await seed();
  });

  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
  });

  describe("posting", () => {
    it("Post now waits out the undo hold, then posts once with its media", async () => {
      const r = await post("p1");
      expect(r.when).toBe("now");
      // Still inside the 30 s hold.
      await expect(publish()).resolves.toStrictEqual([]);
      due();
      await expect(publish()).resolves.toStrictEqual([{ id: requestIdOf(r), outcome: "posted" }]);
      expect(x.posts).toStrictEqual([
        { mediaIds: ["media1"], quoteTweetId: null, text: "Caption for p1" },
      ]);
      // Nothing left.
      await expect(publish()).resolves.toStrictEqual([]);
    });

    it("Post now records the link on the request and the decision", async () => {
      const rid = await postNowAndPublish();
      const q = await req(rid);
      expect(q).toMatchObject({ status: "posted", xMediaIds: ["media1"], xTweetId: "9001" });
      expect(q.postedAt).toBeTruthy();
      await expect(decisionOf("p1")).resolves.toMatchObject({
        status: "posted",
        tweetUrl: "https://x.com/stefangarofalo/status/9001",
      });
    });

    it("a quote post hands off to the owner and never calls X", async () => {
      const r = await post("p1", {
        quoteUrl: "https://x.com/EffectTS_/status/1868000000000000001",
      });
      due();
      await expect(publish()).resolves.toStrictEqual([
        { id: requestIdOf(r), outcome: "awaiting_owner" },
      ]);
      expect(x.posts).toHaveLength(0);
      expect(x.uploads).toHaveLength(0);
      await expect(req(requestIdOf(r))).resolves.toMatchObject({ status: "awaiting_owner" });
    });

    it("a draft first published with a quote hands off prefilled and never calls X", async () => {
      const url = "https://x.com/EffectTS_/status/1868000000000000001";
      await t.mutation(api.feed.upsert, {
        items: [{ caption: "Quote me", id: "q1", quote: { url }, version: 1 }],
        secret: SERVER_SECRET,
      });
      const items = await rows(t, "items");
      const card = must(
        items.find((row) => row.id === "q1"),
        "no item q1",
      );
      // The post sheet prefills its quote link from the stored card.
      const rid = requestIdOf(
        await post("q1", { caption: card.caption, quoteUrl: card.quote?.url ?? null }),
      );
      due();
      await expect(publish()).resolves.toStrictEqual([{ id: rid, outcome: "awaiting_owner" }]);
      expect(x.posts).toHaveLength(0);
      await expect(req(rid)).resolves.toMatchObject({
        payload: { caption: "Quote me", quoteUrl: url },
        status: "awaiting_owner",
      });
    });

    it("awaiting_owner quote posts stay out of the due queue", async () => {
      const rid = requestIdOf(
        await post("p1", { quoteUrl: "https://x.com/EffectTS_/status/1868000000000000001" }),
      );
      due();
      await publish();
      await expect(decisionOf("p1")).resolves.toMatchObject({ status: "awaiting_owner" });
      await expect(req(rid)).resolves.toMatchObject({
        result: "Waiting for you to post the quote in X",
      });
      await expect(publish()).resolves.toStrictEqual([]);
    });

    it("drop quote from awaiting_owner then publishes without quote_tweet_id", async () => {
      const rid = requestIdOf(
        await post("p1", { quoteUrl: "https://x.com/EffectTS_/status/1868000000000000001" }),
      );
      due();
      await publish();
      const dropped = await requestAction(t, "drop_quote", rid);
      expect(dropped.status).toBe(200);
      due();
      await expect(publish()).resolves.toStrictEqual([{ id: rid, outcome: "posted" }]);
      expect(x.posts).toStrictEqual([
        { mediaIds: ["media1"], quoteTweetId: null, text: "Caption for p1" },
      ]);
    });

    it("mark posted from awaiting_owner never calls X", async () => {
      const rid = requestIdOf(
        await post("p1", { quoteUrl: "https://x.com/EffectTS_/status/1868000000000000001" }),
      );
      due();
      await publish();
      const marked = await requestAction(
        t,
        "mark_posted",
        rid,
        "https://x.com/stefangarofalo/status/777",
      );
      expect(marked.status).toBe(200);
      expect(x.posts).toHaveLength(0);
      await expect(req(rid)).resolves.toMatchObject({ status: "posted", xTweetId: "777" });
      await expect(decisionOf("p1")).resolves.toMatchObject({
        tweetUrl: "https://x.com/stefangarofalo/status/777",
      });
    });

    it("retry on a failed quote post hands off instead of calling X", async () => {
      const rid = requestIdOf(
        await post("p1", { quoteUrl: "https://x.com/EffectTS_/status/1868000000000000001" }),
      );
      await failQuote(t, rid);
      const handed = await requestAction(t, "retry", rid);
      expect(handed.status).toBe(200);
      await expect(req(rid)).resolves.toMatchObject({ status: "awaiting_owner" });
      due();
      await expect(publish()).resolves.toStrictEqual([]);
      expect(x.posts).toHaveLength(0);
    });

    it("failed quote posts stay failed after publish (no auto hand-off)", async () => {
      const rid = requestIdOf(
        await post("p1", { quoteUrl: "https://x.com/EffectTS_/status/1868000000000000001" }),
      );
      await failQuote(t, rid);
      due();
      await expect(publish()).resolves.toStrictEqual([]);
      await expect(req(rid)).resolves.toMatchObject({ status: "failed" });
      expect(x.posts).toHaveLength(0);
    });

    it("mark posted from failed quote with X link never calls X or hands off", async () => {
      const rid = requestIdOf(
        await post("p1", { quoteUrl: "https://x.com/EffectTS_/status/1868000000000000001" }),
      );
      await failQuote(t, rid);
      const without = await requestAction(t, "mark_posted", rid);
      expect(without.status).toBe(400);
      const marked = await requestAction(
        t,
        "mark_posted",
        rid,
        "x.com/stefangarofalo/status/2135393022338855171",
      );
      expect(marked.status).toBe(200);
      expect(x.posts).toHaveLength(0);
      await expect(req(rid)).resolves.toMatchObject({
        status: "posted",
        xTweetId: "2135393022338855171",
      });
      await expect(decisionOf("p1")).resolves.toMatchObject({
        status: "posted",
        tweetUrl: "https://x.com/stefangarofalo/status/2135393022338855171",
      });
    });

    it("a second approve while awaiting_owner reuses the hand-off request", async () => {
      const quoteUrl = "https://x.com/EffectTS_/status/1868000000000000001";
      const first = await post("p1", { quoteUrl });
      due();
      await publish();
      const rid = requestIdOf(first);
      await expect(req(rid)).resolves.toMatchObject({ status: "awaiting_owner" });
      const again = await post("p1", {
        caption: "Caption for p1",
        key: "zzzzzzzz-9999",
        quoteUrl,
      });
      expect(requestIdOf(again)).toBe(rid);
      const posts = await t.run(
        async (ctx) =>
          await ctx.db
            .query("requests")
            .withIndex("byItem", (q) => q.eq("itemId", "p1"))
            .collect(),
      );
      expect(posts.filter((row) => row.kind === "post")).toHaveLength(1);
    });

    it("two overlapping cron runs send it once", async () => {
      await post("p1");
      due();
      x.delayMs = 30;
      const [a, b] = await Promise.all([publish(), publish()]);
      expect([...a, ...b].filter((o) => o.outcome === "posted")).toHaveLength(1);
      expect(x.posts).toHaveLength(1);
    });

    it("a retried POST from the phone (same key or same caption) does not queue a second post", async () => {
      const a = await post("p1", { key: "abcdefgh-1234" });
      const b = await post("p1", { key: "abcdefgh-1234" });
      expect(b).toMatchObject({ duplicate: true, requestId: requestIdOf(a) });
      const c = await post("p1");
      expect(c).toMatchObject({ duplicate: true });
      await expect(rows(t, "requests")).resolves.toHaveLength(1);
    });

    it("Undo before the API call cancels it and keeps your caption on the draft", async () => {
      const rid = requestIdOf(await post("p1", { caption: "My own words" }));
      const canceled = await cancel(rid);
      expect(canceled.status).toBe(200);
      due();
      await publish();
      expect(x.posts).toHaveLength(0);
      await expect(req(rid)).resolves.toMatchObject({ status: "canceled" });
      const items = await rows(t, "items");
      expect(items.find((i) => i.id === "p1")).toMatchObject({ caption: "My own words" });
      const feed = await cards(t);
      expect(feed.some((card) => card.id === "p1")).toBeTruthy();
    });

    it("Undo while media uploads stops it at the commit point; Undo during the API call is refused", async () => {
      const rid = requestIdOf(await post("p1"));
      due();
      // The cancel lands after the claim, before the commit.
      x.beforeUpload = async () => {
        await cancel(rid);
      };
      await expect(outcomeOf(publish())).resolves.toBe("canceled");
      expect(x.posts).toHaveLength(0);
      delete x.beforeUpload;

      const rid2 = requestIdOf(await post("p2"));
      due();
      let refused: number | null = null;
      x.beforePost = async () => {
        const answered = await cancel(rid2);
        refused = answered.status;
      };
      await publish();
      expect(refused).toBe(409);
      await expect(req(rid2)).resolves.toMatchObject({ status: "posted" });
    });

    it("an unknown outcome is never retried by the cron, and blocks the same caption", async () => {
      const rid = await failWithUnknownOutcome();
      const failed = await req(rid);
      expect(failed.status).toBe("failed");
      expect(failed.result).toMatch(/Check X before retrying/u);
      clock.advance(3 * 3600e3);
      await publish();
      expect(x.posts).toHaveLength(0);
      const [led] = await rows(t, "xPosts");
      expect(led?.status).toBe("unknown");
      // A different request with the same caption is blocked too.
      const again = await repostSameCaption();
      const blocked = await req(again);
      expect(blocked.result).toMatch(/may already be on X/u);
    });

    it("an unknown outcome is sent by your Retry", async () => {
      const rid = await failWithUnknownOutcome();
      clock.advance(3 * 3600e3);
      await publish();
      await repostSameCaption();
      const retried = await retry(rid);
      expect(retried.status).toBe(200);
      await publish();
      await expect(req(rid)).resolves.toMatchObject({ status: "posted" });
      expect(x.posts).toHaveLength(1);
    });

    it("transient errors before anything was sent retry with backoff; X refusing the post fails it", async () => {
      const rid = requestIdOf(await post("p1"));
      due();
      x.failUpload = [
        new XApiError({
          kind: "definite",
          message: "X API POST /2/media/upload/initialize: ECONNRESET",
        }),
      ];
      await expect(outcomeOf(publish())).resolves.toBe("retry");
      const waiting = await req(rid);
      expect({
        retrying: /retrying at/u.test(waiting.result ?? ""),
        runAt: waiting.runAt,
        status: waiting.status,
      }).toStrictEqual({ retrying: true, runAt: Date.now() + 2 * 60_000, status: "queued" });
      clock.advance(2 * 60_000 + 1);
      x.fail = [
        new XApiError({
          kind: "definite",
          message: "X API 403: You are not allowed to create a Tweet with duplicate content.",
          status: 403,
        }),
      ];
      await expect(outcomeOf(publish())).resolves.toBe("failed");
      const q = await req(rid);
      expect(q.result).toMatch(/duplicate content/u);
      // X refused it: no ledger entry blocks a fixed retry.
      await expect(rows(t, "xPosts")).resolves.toHaveLength(0);
    });

    it("a rate limit waits until X says it resets", async () => {
      const rid = requestIdOf(await post("p1"));
      due();
      const reset = Date.now() + 7 * 60_000;
      x.fail = [
        new XApiError({
          kind: "rate_limited",
          message: "X rate limit",
          retryAt: reset,
          status: 429,
        }),
      ];
      await publish();
      const q = await req(rid);
      expect(q.runAt).toBe(reset);
    });

    it("the same caption from another request in 14 days is recorded, not posted again", async () => {
      await post("p1");
      due();
      await publish();
      const rid = requestIdOf(await post("p2", { caption: "Caption  for P1 " }));
      clock.advance(31_000);
      await publish();
      const q = await req(rid);
      expect(q.status).toBe("posted");
      expect(q.result).toMatch(/already posted/u);
      expect(x.posts).toHaveLength(1);
    });

    it("a run that died mid-call is failed for you to check; one that died before is retried", async () => {
      const a = requestIdOf(await post("p1"));
      const b = requestIdOf(await post("p2", { caption: "other" }));
      due();
      // Simulate: a claimed and committed (pending ledger), b only claimed, then the function was killed.
      await t.run(async (ctx) => {
        const at = Date.now();
        const killMidRun = async (id: string, status: "claimed" | "posting") => {
          const row = must(
            await ctx.db
              .query("requests")
              .withIndex("byId", (q) => q.eq("id", id))
              .unique(),
            `no request ${id}`,
          );
          await ctx.db.patch(row._id, { claimedAt: at, lockToken: "dead", status });
        };
        await Promise.all([killMidRun(a, "posting"), killMidRun(b, "claimed")]);
        await ctx.db.insert("xPosts", {
          captionHash: "h",
          createdAt: at,
          dry: false,
          id: "x1",
          partIndex: 0,
          requestId: a,
          status: "pending",
          updatedAt: at,
        });
      });
      clock.advance(11 * 60_000);
      await expect(sweep()).resolves.toBe(2);
      await expect(req(a)).resolves.toMatchObject({ status: "failed" });
      await expect(req(b)).resolves.toMatchObject({ status: "queued" });
      await publish();
      expect(x.posts.map((p) => p.text)).toStrictEqual(["other"]);
    });

    it("dry run goes all the way through without links, and never blocks the real post", async () => {
      const rid = requestIdOf(await post("p1"));
      due();
      await runPublishing(app, layerDryRun)(publishDue());
      const dry = await req(rid);
      const d = await decisionOf("p1");
      expect({
        dryResult: /Dry run/u.test(dry.result ?? ""),
        dryTweet: (dry.xTweetId ?? "").startsWith("dry-"),
        status: dry.status,
        tweetUrl: d.tweetUrl,
      }).toStrictEqual({ dryResult: true, dryTweet: true, status: "posted", tweetUrl: null });
      const real = await repostSameCaption();
      expect(x.posts).toHaveLength(1);
      await expect(req(real)).resolves.toMatchObject({ result: "posted" });
    });
  });

  describe("hot hours", () => {
    it("Schedule picks the next free slot inside 15:00-19:00 Rome, 150 minutes apart", async () => {
      await startAt(rome("2026-12-21", "11:00"));
      const a = await post("p1", { when: "auto" });
      const b = await post("p2", { caption: "two", when: "auto" });
      const c = await post("p3", { caption: "three", when: "auto" });
      expect([a.runAt, b.runAt, c.runAt]).toStrictEqual(
        [rome("2026-12-21", "15:00"), rome("2026-12-21", "17:30"), rome("2026-12-22", "15:00")].map(
          (at) => new Date(at).toISOString(),
        ),
      );
      const d = await decisionOf("p1");
      expect(d.status).toBe("scheduled");
    });

    it("an auto post moves on if something went out too recently", async () => {
      await startAt(rome("2026-12-21", "14:00"));
      // Lands at 15:00.
      const a = requestIdOf(await post("p1", { when: "auto" }));
      clock.set(rome("2026-12-21", "14:40"));
      await post("p2", { caption: "right now", when: "now" });
      clock.advance(31_000);
      // The "now" post goes out at 14:40.
      await publish();
      clock.set(rome("2026-12-21", "15:00"));
      await publish();
      const q = await req(a);
      expect(q.status).toBe("queued");
      expect(q.result).toMatch(/Moved to the next hot-hours slot/u);
      expect(new Date(must(q.runAt, "no runAt")).toISOString()).toBe(
        new Date(rome("2026-12-21", "17:15")).toISOString(),
      );
      expect(x.posts).toHaveLength(1);
    });

    it("an auto post found long after its slot at night waits for tomorrow", async () => {
      await startAt(rome("2026-12-21", "14:00"));
      const a = requestIdOf(await post("p1", { when: "auto" }));
      clock.set(rome("2026-12-21", "22:00"));
      await publish();
      const q = await req(a);
      expect(new Date(must(q.runAt, "no runAt")).toISOString()).toBe(
        new Date(rome("2026-12-22", "15:00")).toISOString(),
      );
      expect(x.posts).toHaveLength(0);
    });

    it("a post moved by a new gap stays put at its old time and goes out once at the new one", async () => {
      await startAt(rome("2026-12-21", "14:00"));
      await post("p1", { when: "auto" });
      const second = requestIdOf(await post("p2", { caption: "two", when: "auto" }));
      await t.mutation(api.schedule.setSpacing, {
        cfg: cfgOf(),
        secret: SERVER_SECRET,
        spacingMin: 240,
      });
      clock.set(rome("2026-12-21", "15:00"));
      await publish();
      // A hand-off left over from the old 17:30 slot finds nothing due.
      clock.set(rome("2026-12-21", "17:30"));
      await expect(publish({ onlyId: second })).resolves.toStrictEqual([]);
      expect(x.posts).toHaveLength(1);
      // The new slot is 19:00, a gap after 15:00 although the first post went up a moment later than that.
      clock.set(rome("2026-12-21", "19:00"));
      await Promise.all([publish(), publish({ onlyId: second })]);
      await publish();
      expect(x.posts.map((sent) => sent.text)).toStrictEqual(["Caption for p1", "two"]);
    });

    it("a tightly packed queue goes out slot by slot, in order", async () => {
      await startAt(rome("2026-12-21", "14:00"));
      await post("p1", { when: "auto" });
      await post("p2", { caption: "two", when: "auto" });
      await post("p3", { caption: "three", when: "auto" });
      await t.mutation(api.schedule.setSpacing, {
        cfg: cfgOf(),
        secret: SERVER_SECRET,
        spacingMin: 60,
      });
      // Each run starts a few seconds after its slot.
      clock.set(rome("2026-12-21", "15:00") + 20_000);
      await publish();
      clock.set(rome("2026-12-21", "16:00") + 5000);
      await publish();
      clock.set(rome("2026-12-21", "17:00") + 2000);
      await publish();
      expect(x.posts.map((sent) => sent.text)).toStrictEqual(["Caption for p1", "two", "three"]);
    });

    it("a picked time is used as is", async () => {
      const r = await post("p1", { scheduleAt: "2026-12-25T21:30:00+01:00", when: "at" });
      expect(r.runAt).toBe("2026-12-25T20:30:00.000Z");
    });
  });

  describe("threads", () => {
    it("posts each part as a reply to the one before", async () => {
      const { tid, rid } = await makeThread();
      due();
      await expect(outcomeOf(publish())).resolves.toBe("posted");
      expect(x.posts).toStrictEqual([
        { inReplyTo: null, mediaIds: ["media1"], text: "one" },
        { inReplyTo: "9001", mediaIds: [], text: "two (text only)" },
        { inReplyTo: "9002", mediaIds: ["media2"], text: "three" },
      ]);
      await expect(threadOf(tid)).resolves.toMatchObject({
        parts: [{ tweetId: "9001" }, { tweetId: "9002" }, { tweetId: "9003" }],
        status: "posted",
        url: "https://x.com/stefangarofalo/status/9001",
      });
      await expect(req(rid)).resolves.toMatchObject({ xTweetId: "9001" });
      // The pieces keep their own cards.
      const feed = await cards(t);
      expect(
        feed
          .filter((card) => !("thread" in card))
          .map((card) => card.id)
          .toSorted(),
      ).toStrictEqual(["p1", "p2", "p3"]);
    });

    it("a failure mid-thread resumes at the next part without reposting", async () => {
      const { rid } = await makeThread();
      due();
      // Fail the second upload (part 3's media); parts 1 and 2 go out first.
      x.failUploadCall = {
        call: 2,
        failure: new XApiError({ kind: "definite", message: "X API 503: upload", status: 503 }),
      };
      await expect(outcomeOf(publish())).resolves.toBe("retry");
      expect(x.posts.map((p) => p.text)).toStrictEqual(["one", "two (text only)"]);
      const q = await req(rid);
      expect(q.result).toMatch(/Stopped at part 3, 2 of 3 posted|2 of 3/u);
      clock.advance(3 * 60_000);
      await expect(outcomeOf(publish())).resolves.toBe("posted");
      expect(x.posts.map((p) => [p.text, p.inReplyTo])).toStrictEqual([
        ["one", null],
        ["two (text only)", "9001"],
        ["three", "9002"],
      ]);
    });

    it("Undo on a partly posted thread stops the rest", async () => {
      const { rid } = await makeThread();
      due();
      const { outcome, refused, stop } = await cancelBetweenParts(rid);
      expect(outcome).toBe("canceled");
      // A cancel while a part is being sent is refused...
      expect(refused).toBe(409);
      // ...one between parts (here: while part 3's media uploads) stops the rest.
      expect(stop).toMatchObject({ of: 3, ok: true, stopped: true, up: 2 });
      expect(x.posts.map((p) => p.text)).toStrictEqual(["one", "two (text only)"]);
      await expect(req(rid)).resolves.toMatchObject({ status: "failed" });
    });

    it("a partly posted thread that was stopped cannot go back to a draft; Retry finishes it", async () => {
      const { tid, rid } = await makeThread();
      due();
      await cancelBetweenParts(rid);
      await expect(threadOf(tid)).resolves.toMatchObject({ status: "failed" });
      const recanceled = await cancel(rid);
      expect(recanceled.status).toBe(409);
      const retried = await retry(rid);
      expect(retried.status).toBe(200);
      await expect(outcomeOf(publish())).resolves.toBe("posted");
      expect(x.posts.map((p) => [p.text, p.inReplyTo])).toStrictEqual([
        ["one", null],
        ["two (text only)", "9001"],
        ["three", "9002"],
      ]);
    });

    it("a thread that runs out of time continues on the next run", async () => {
      const { rid } = await makeThread();
      due();
      let calls = 0;
      x.afterPost = () => {
        calls += 1;
        if (calls === 1) {
          clock.advance(250_000);
        }
        return Promise.resolve();
      };
      await expect(outcomeOf(publish({ deadline: Date.now() + 240_000 }))).resolves.toBe("partial");
      const q = await req(rid);
      expect(q.result).toMatch(/1 of 3 posted, continuing/u);
      await expect(outcomeOf(publish())).resolves.toBe("posted");
      expect(x.posts.map((p) => p.text)).toStrictEqual(["one", "two (text only)", "three"]);
    });

    it("Undo before any part went out puts the thread back as a draft", async () => {
      const { tid, rid } = await makeThread();
      const canceled = await cancel(rid);
      expect(canceled.status).toBe(200);
      await expect(threadOf(tid)).resolves.toMatchObject({ requestId: null, status: "draft" });
      const [first] = await cards(t);
      expect(first?.id).toBe(`thread:${tid}`);
    });
  });

  describe("follow-up after a write", () => {
    it("publishes a Post now once its undo hold is over, after the response", async () => {
      const r = await post("p1");
      due();
      const { drained } = await followAndDrain(
        followUp({ publish: true, requestId: requestIdOf(r), runAt: r.runAt ?? null }),
      );
      expect(drained).toBe(1);
      expect(x.posts.map((p) => p.text)).toStrictEqual(["Caption for p1"]);
      await expect(req(requestIdOf(r))).resolves.toMatchObject({ status: "posted" });
    });

    it("a write result asks for it: a new Post now publishes, a retried duplicate does not", async () => {
      const first = await post("p1", { key: "abcdefgh-1234" });
      const again = await post("p1", { key: "abcdefgh-1234" });
      due();
      await expect(followAndDrain(followUpResult(again))).resolves.toMatchObject({ drained: 0 });
      await expect(followAndDrain(followUpResult(first))).resolves.toMatchObject({ drained: 1 });
      expect(x.posts).toHaveLength(1);
    });

    it("POST /api/follow-up relays an edit request to the pipeline webhook, for the owner only", async () => {
      const hook = fakeServer(() => new Response(null, { status: 204 }));
      app = testApp({
        fetch: hook.send,
        settings: { webhookUrl: "https://pipeline.example/hook" },
      });
      ({ t } = app);
      await seed();
      const edit = await decide(t, { action: "edit", id: "p1", note: "make it shorter" });
      const requestId = requestIdOf(edit);
      const body = JSON.stringify({ relay: edit.relay, requestId });
      const stranger = new Request("https://feed.example/api/follow-up", { body, method: "POST" });
      const refused = await runPublishing(app, x.layer)(followUpRoute(stranger, {}));
      expect(refused.status).toBe(401);
      const owner = await ownerRequest(app, "/api/follow-up", { body, method: "POST" });
      const answered = await followAndDrain(
        Effect.flatMap(followUpRoute(owner, {}), (response) =>
          Effect.promise(() => response.text()),
        ),
      );
      expect(answered).toStrictEqual({ drained: 1, value: '{"ok":true}' });
      const [sent] = hook.seen;
      expect({ method: sent?.method, url: sent?.url }).toStrictEqual({
        method: "POST",
        url: "https://pipeline.example/hook",
      });
      expect(jsonBody(must(sent, "relay call"))).toMatchObject({
        id: requestId,
        kind: "edit",
        piece: 1,
        text: "make it shorter",
        title: "Piece 1",
      });
      await expect(req(requestId)).resolves.toMatchObject({ status: "sent" });
    });

    it("POST /api/follow-up takes a hand-off from Convex with the server secret, and no other bearer", async () => {
      const hook = fakeServer(() => new Response(null, { status: 204 }));
      app = testApp({
        fetch: hook.send,
        settings: { webhookUrl: "https://pipeline.example/hook" },
      });
      ({ t } = app);
      await seed();
      const edit = await decide(t, { action: "edit", id: "p1", note: "make it shorter" });
      const requestId = requestIdOf(edit);
      const body = JSON.stringify({ relay: true, requestId, runAt: null });
      const call = (secret: string) =>
        new Request("https://feed.example/api/follow-up", {
          body,
          headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
          method: "POST",
        });
      const forged = await runPublishing(app, x.layer)(followUpRoute(call(AGENT_TOKEN), {}));
      expect(forged.status).toBe(401);
      const answered = await followAndDrain(
        Effect.flatMap(followUpRoute(call(SERVER_SECRET), {}), (response) =>
          Effect.promise(() => response.text()),
        ),
      );
      expect(answered).toStrictEqual({ drained: 1, value: '{"ok":true}' });
      expect(hook.seen.map((sent) => sent.url)).toStrictEqual(["https://pipeline.example/hook"]);
      await expect(req(requestId)).resolves.toMatchObject({ status: "sent" });
    });
  });
});
