import { setTimeout as wait } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Backend } from "@/lib/backend";
import { decide, feed, upsertItems } from "@/lib/feed/items";
import { requestAction } from "@/lib/feed/requests";
import { threadAction } from "@/lib/feed/threads";
import type { JsonRecord } from "@/lib/json";
import { publishDue, sweepStale } from "@/lib/publish/publisher";
import type { PublishDeps } from "@/lib/publish/publisher";
import { createDryRunClient, XApiError } from "@/lib/x/client";
import type { CreateTweet, XApi } from "@/lib/x/client";
import { addMedia, body, clock, must, requestRow, rome, rows, testBackend } from "./helpers";
import type { TestConvex } from "./helpers";

interface FakeX extends XApi {
  posts: CreateTweet[];
  uploads: string[];
  fail: Error[];
  failUpload: Error[];
  delayMs: number;
  onPost?: () => Promise<void> | void;
}

const fakeX = (): FakeX => {
  let uploaded = 0;
  const x: FakeX = {
    async createTweet(tweet) {
      if (x.delayMs) {
        await wait(x.delayMs);
      }
      await x.onPost?.();
      const failure = x.fail.shift();
      if (failure) {
        throw failure;
      }
      x.posts.push(tweet);
      return { id: String(9000 + x.posts.length), text: tweet.text };
    },
    delayMs: 0,
    dryRun: false,
    fail: [],
    failUpload: [],
    posts: [],
    uploadMedia(_data, contentType) {
      const failure = x.failUpload.shift();
      if (failure) {
        return Promise.reject(failure);
      }
      x.uploads.push(contentType);
      uploaded += 1;
      return Promise.resolve(`media${uploaded}`);
    },
    uploads: [],
    waitMedia() {
      return Promise.resolve(true);
    },
  };
  return x;
};

let db: Backend;
let deps: PublishDeps;
let t: TestConvex;
let x: FakeX;

const readMedia = (key: string) =>
  Promise.resolve({
    contentType: key.endsWith(".mp4") ? "video/mp4" : "image/png",
    data: new Uint8Array([1, 2, 3]),
  });

const seed = async (n = 3) => {
  await addMedia(t, ...Array.from({ length: n }, (_, k) => `m/p${k + 1}.png`));
  const r = await upsertItems(
    db,
    Array.from({ length: n }, (_, k) => ({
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
  );
  expect(r.status).toBe(200);
};

/** Convex time only moves forward, so a test that starts earlier than beforeEach gets a fresh deployment at that time. */
const startAt = async (at: number) => {
  clock.set(at);
  ({ backend: db, t } = testBackend());
  deps = { ...deps, backend: db };
  await seed();
};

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
const post = async (id: string, extra: JsonRecord = {}) =>
  body(
    await decide(db, { action: "post", caption: `Caption for ${id}`, id, when: "now", ...extra }),
  );
const due = () => clock.advance(31_000);
/** The outcome of the first request a publish run handled. */
const outcomeOf = async (run: ReturnType<typeof publishDue>) => {
  const [first] = await run;
  return first?.outcome;
};
const cancel = (id: string) => requestAction(db, { action: "cancel", id });
const retry = (id: string) => requestAction(db, { action: "retry", id });

/** Post now, wait out the hold and run the publisher once. */
const postNowAndPublish = async () => {
  const r = await post("p1");
  due();
  await publishDue(deps);
  return r;
};

/** Post now, then the X call ends in an unknown outcome (the post may be on X). */
const failWithUnknownOutcome = async () => {
  const r = await post("p1");
  due();
  x.fail = [new XApiError("X API POST /2/tweets: socket hang up", "unknown")];
  await publishDue(deps);
  return r;
};

/** A different request with the same caption as p1, published once its hold is over. */
const repostSameCaption = async () => {
  const again = await post("p2", { caption: "Caption for p1" });
  clock.advance(31_000);
  await publishDue(deps);
  return again;
};

/** A three-part thread from p1, a text-only part and p2, sent with Post now. */
const makeThread = async () => {
  const m = await body(await threadAction(db, { action: "make", itemIds: ["p1", "p2"] }));
  const parts = [
    { itemId: "p1", text: "one" },
    { itemId: null, text: "two (text only)" },
    { itemId: "p2", text: "three" },
  ];
  const p = await body(
    await threadAction(db, { action: "post", id: m.thread.threadId, parts, when: "now" }),
  );
  const rid: string = p.requestId;
  const tid: string = m.thread.threadId;
  return { rid, tid };
};

/**
 * Runs a due thread where a cancel lands while part 1 is being sent (refused) and another while part 3's media
 * uploads (stops the rest), then puts the fake X back.
 */
const cancelBetweenParts = async (rid: string) => {
  const origPost = x.createTweet;
  let refused = 0;
  x.createTweet = async (tweet) => {
    if (tweet.text === "one") {
      const answer = await cancel(rid);
      refused = answer.status;
    }
    return origPost(tweet);
  };
  let stop: JsonRecord | null = null;
  let uploads = 0;
  const origUp = x.uploadMedia;
  x.uploadMedia = async (data, contentType) => {
    uploads += 1;
    if (uploads === 2) {
      stop = await body(await cancel(rid));
    }
    return origUp(data, contentType);
  };
  const outcome = await outcomeOf(publishDue(deps));
  x.createTweet = origPost;
  x.uploadMedia = origUp;
  return { outcome, refused, stop };
};

describe("publisher", () => {
  beforeEach(async () => {
    clock.set(rome("2026-12-21", "15:10"));
    ({ backend: db, t } = testBackend());
    x = fakeX();
    deps = { backend: db, handle: "stefangarofalo", readMedia, x };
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
      await expect(publishDue(deps)).resolves.toStrictEqual([]);
      due();
      await expect(publishDue(deps)).resolves.toStrictEqual([
        { id: r.requestId, outcome: "posted" },
      ]);
      expect(x.posts).toStrictEqual([
        { mediaIds: ["media1"], quoteTweetId: null, text: "Caption for p1" },
      ]);
      // Nothing left.
      await expect(publishDue(deps)).resolves.toStrictEqual([]);
    });

    it("Post now records the link on the request and the decision", async () => {
      const r = await postNowAndPublish();
      const q = await req(r.requestId);
      expect(q).toMatchObject({ status: "posted", xMediaIds: ["media1"], xTweetId: "9001" });
      expect(q.postedAt).toBeTruthy();
      await expect(decisionOf("p1")).resolves.toMatchObject({
        status: "posted",
        tweetUrl: "https://x.com/stefangarofalo/status/9001",
      });
    });

    it("a quote post sends quote_tweet_id from the link", async () => {
      await post("p1", { quoteUrl: "https://x.com/EffectTS_/status/1868000000000000001" });
      due();
      await publishDue(deps);
      expect(x.posts[0]?.quoteTweetId).toBe("1868000000000000001");
    });

    it("two overlapping cron runs send it once", async () => {
      await post("p1");
      due();
      x.delayMs = 30;
      const [a, b] = await Promise.all([publishDue(deps), publishDue(deps)]);
      expect([...a, ...b].filter((o) => o.outcome === "posted")).toHaveLength(1);
      expect(x.posts).toHaveLength(1);
    });

    it("a retried POST from the phone (same key or same caption) does not queue a second post", async () => {
      const a = await post("p1", { key: "abcdefgh-1234" });
      const b = await post("p1", { key: "abcdefgh-1234" });
      expect(b).toMatchObject({ duplicate: true, requestId: a.requestId });
      const c = await post("p1");
      expect(c).toMatchObject({ duplicate: true });
      await expect(rows(t, "requests")).resolves.toHaveLength(1);
    });

    it("Undo before the API call cancels it and keeps your caption on the draft", async () => {
      const r = await post("p1", { caption: "My own words" });
      const canceled = await cancel(r.requestId);
      expect(canceled.status).toBe(200);
      due();
      await publishDue(deps);
      expect(x.posts).toHaveLength(0);
      await expect(req(r.requestId)).resolves.toMatchObject({ status: "canceled" });
      const items = await rows(t, "items");
      expect(items.find((i) => i.id === "p1")).toMatchObject({ caption: "My own words" });
      const cards = await feed(db);
      expect(cards.some((i) => i.id === "p1")).toBeTruthy();
    });

    it("Undo while media uploads stops it at the commit point; Undo during the API call is refused", async () => {
      const r = await post("p1");
      due();
      // The cancel lands after the claim, before the commit.
      x.fail = [];
      const orig = x.uploadMedia;
      x.uploadMedia = async (data, contentType) => {
        await cancel(r.requestId);
        return orig(data, contentType);
      };
      await expect(outcomeOf(publishDue(deps))).resolves.toBe("canceled");
      expect(x.posts).toHaveLength(0);

      const r2 = await post("p2");
      due();
      let refused: number | null = null;
      x.onPost = async () => {
        const answer = await cancel(r2.requestId);
        refused = answer.status;
      };
      await publishDue(deps);
      expect(refused).toBe(409);
      await expect(req(r2.requestId)).resolves.toMatchObject({ status: "posted" });
    });

    it("an unknown outcome is never retried by the cron, and blocks the same caption", async () => {
      const r = await failWithUnknownOutcome();
      await expect(req(r.requestId)).resolves.toMatchObject({
        result: expect.stringMatching(/Check X before retrying/u),
        status: "failed",
      });
      clock.advance(3 * 3600e3);
      await publishDue(deps);
      expect(x.posts).toHaveLength(0);
      const [led] = await rows(t, "xPosts");
      expect(led?.status).toBe("unknown");
      // A different request with the same caption is blocked too.
      const again = await repostSameCaption();
      await expect(req(again.requestId)).resolves.toMatchObject({
        result: expect.stringMatching(/may already be on X/u),
      });
    });

    it("an unknown outcome is sent by your Retry", async () => {
      const r = await failWithUnknownOutcome();
      clock.advance(3 * 3600e3);
      await publishDue(deps);
      await repostSameCaption();
      const retried = await retry(r.requestId);
      expect(retried.status).toBe(200);
      await publishDue(deps);
      await expect(req(r.requestId)).resolves.toMatchObject({ status: "posted" });
      expect(x.posts).toHaveLength(1);
    });

    it("transient errors before anything was sent retry with backoff; X refusing the post fails it", async () => {
      const r = await post("p1");
      due();
      x.failUpload = [
        new XApiError("X API POST /2/media/upload/initialize: ECONNRESET", "definite"),
      ];
      await expect(outcomeOf(publishDue(deps))).resolves.toBe("retry");
      await expect(req(r.requestId)).resolves.toMatchObject({
        result: expect.stringMatching(/retrying at/u),
        runAt: Date.now() + 2 * 60_000,
        status: "queued",
      });
      clock.advance(2 * 60_000 + 1);
      x.fail = [
        new XApiError(
          "X API 403: You are not allowed to create a Tweet with duplicate content.",
          "definite",
          403,
        ),
      ];
      await expect(outcomeOf(publishDue(deps))).resolves.toBe("failed");
      const q = await req(r.requestId);
      expect(q.result).toMatch(/duplicate content/u);
      // X refused it: no ledger entry blocks a fixed retry.
      await expect(rows(t, "xPosts")).resolves.toHaveLength(0);
    });

    it("a rate limit waits until X says it resets", async () => {
      const r = await post("p1");
      due();
      const reset = Date.now() + 7 * 60_000;
      x.fail = [new XApiError("X rate limit", "rate_limited", 429, reset)];
      await publishDue(deps);
      const q = await req(r.requestId);
      expect(q.runAt).toBe(reset);
    });

    it("the same caption from another request in 14 days is recorded, not posted again", async () => {
      await post("p1");
      due();
      await publishDue(deps);
      const b = await post("p2", { caption: "Caption  for P1 " });
      clock.advance(31_000);
      await publishDue(deps);
      const q = await req(b.requestId);
      expect(q.status).toBe("posted");
      expect(q.result).toMatch(/already posted/u);
      expect(x.posts).toHaveLength(1);
    });

    it("a run that died mid-call is failed for you to check; one that died before is retried", async () => {
      const a = await post("p1");
      const b = await post("p2", { caption: "other" });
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
        await Promise.all([killMidRun(a.requestId, "posting"), killMidRun(b.requestId, "claimed")]);
        await ctx.db.insert("xPosts", {
          captionHash: "h",
          createdAt: at,
          dry: false,
          id: "x1",
          partIndex: 0,
          requestId: a.requestId,
          status: "pending",
          updatedAt: at,
        });
      });
      clock.advance(11 * 60_000);
      await expect(sweepStale(deps)).resolves.toBe(2);
      await expect(req(a.requestId)).resolves.toMatchObject({ status: "failed" });
      await expect(req(b.requestId)).resolves.toMatchObject({ status: "queued" });
      await publishDue(deps);
      expect(x.posts.map((p) => p.text)).toStrictEqual(["other"]);
    });

    it("dry run goes all the way through without links, and never blocks the real post", async () => {
      const dry = { ...deps, x: createDryRunClient() };
      const r = await post("p1");
      due();
      await publishDue(dry);
      await expect(req(r.requestId)).resolves.toMatchObject({
        result: expect.stringMatching(/Dry run/u),
        status: "posted",
        xTweetId: expect.stringMatching(/^dry-/u),
      });
      const d = await decisionOf("p1");
      expect(d.tweetUrl).toBeNull();
      const real = await repostSameCaption();
      expect(x.posts).toHaveLength(1);
      await expect(req(real.requestId)).resolves.toMatchObject({ result: "posted" });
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
      const a = await post("p1", { when: "auto" });
      clock.set(rome("2026-12-21", "14:40"));
      await post("p2", { caption: "right now", when: "now" });
      clock.advance(31_000);
      // The "now" post goes out at 14:40.
      await publishDue(deps);
      clock.set(rome("2026-12-21", "15:00"));
      await publishDue(deps);
      const q = await req(a.requestId);
      expect(q.status).toBe("queued");
      expect(q.result).toMatch(/Moved to the next hot-hours slot/u);
      expect(new Date(must(q.runAt, "no runAt")).toISOString()).toBe(
        new Date(rome("2026-12-21", "17:15")).toISOString(),
      );
      expect(x.posts).toHaveLength(1);
    });

    it("an auto post found long after its slot at night waits for tomorrow", async () => {
      await startAt(rome("2026-12-21", "14:00"));
      const a = await post("p1", { when: "auto" });
      clock.set(rome("2026-12-21", "22:00"));
      await publishDue(deps);
      const q = await req(a.requestId);
      expect(new Date(must(q.runAt, "no runAt")).toISOString()).toBe(
        new Date(rome("2026-12-22", "15:00")).toISOString(),
      );
      expect(x.posts).toHaveLength(0);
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
      await expect(outcomeOf(publishDue(deps))).resolves.toBe("posted");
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
      const cards = await feed(db);
      expect(
        cards
          .filter((i) => !("thread" in i))
          .map((i) => i.id)
          .toSorted(),
      ).toStrictEqual(["p1", "p2", "p3"]);
    });

    it("a failure mid-thread resumes at the next part without reposting", async () => {
      const { rid } = await makeThread();
      due();
      // Fail the second upload (part 3's media); parts 1 and 2 go out first.
      let uploads = 0;
      const orig = x.uploadMedia;
      x.fail = [];
      x.uploadMedia = (data, contentType) => {
        uploads += 1;
        if (uploads === 2) {
          return Promise.reject(new XApiError("X API 503: upload", "definite", 503));
        }
        return orig(data, contentType);
      };
      await expect(outcomeOf(publishDue(deps))).resolves.toBe("retry");
      expect(x.posts.map((p) => p.text)).toStrictEqual(["one", "two (text only)"]);
      const q = await req(rid);
      expect(q.result).toMatch(/Stopped at part 3, 2 of 3 posted|2 of 3/u);
      clock.advance(3 * 60_000);
      await expect(outcomeOf(publishDue(deps))).resolves.toBe("posted");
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
      await expect(outcomeOf(publishDue(deps))).resolves.toBe("posted");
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
      const orig = x.createTweet;
      x.createTweet = async (tweet) => {
        calls += 1;
        const r = await orig(tweet);
        if (calls === 1) {
          clock.advance(250_000);
        }
        return r;
      };
      await expect(outcomeOf(publishDue(deps, { deadline: Date.now() + 240_000 }))).resolves.toBe(
        "partial",
      );
      const q = await req(rid);
      expect(q.result).toMatch(/1 of 3 posted, continuing/u);
      await expect(outcomeOf(publishDue(deps))).resolves.toBe("posted");
      expect(x.posts.map((p) => p.text)).toStrictEqual(["one", "two (text only)", "three"]);
    });

    it("Undo before any part went out puts the thread back as a draft", async () => {
      const { tid, rid } = await makeThread();
      const canceled = await cancel(rid);
      expect(canceled.status).toBe(200);
      await expect(threadOf(tid)).resolves.toMatchObject({ requestId: null, status: "draft" });
      const [first] = await feed(db);
      expect(first?.id).toBe(`thread:${tid}`);
    });
  });
});
