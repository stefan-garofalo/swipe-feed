import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Backend } from "@/lib/backend";
import { decide, defer, feed, pulse, restore, skipped, upsertItems } from "@/lib/feed/items";
import { agentClaim, agentPending, agentStatus, reorder, saveSettings } from "@/lib/feed/requests";
import { agentThread, agentThreadSplit, threadAction } from "@/lib/feed/threads";
import type { JsonRecord } from "@/lib/json";
import { nextAutoSlot } from "@/lib/schedule/service";
import { makeSession, verifySession, safeEqual } from "@/lib/auth";
import {
  addMedia as storeMedia,
  body,
  clock,
  must,
  requestRow,
  rome,
  rows,
  testBackend,
} from "./helpers";
import type { TestConvex } from "./helpers";

interface Part extends JsonRecord {
  itemId: string | null;
  text: string;
}

let db: Backend;
let t: TestConvex;
const item = async (id: string) => {
  const cards = await feed(db);
  return cards.find((i) => i.id === id);
};
const ids = async () => {
  const cards = await feed(db);
  return cards.map((i) => i.id);
};
const firstId = async () => {
  const list = await ids();
  return list[0];
};
const addMedia = (...keys: string[]) => storeMedia(t, ...keys);
const piece = (n: number, extra = {}) => ({
  aspect: 1,
  batch: "b1",
  caption: `Caption ${n}`,
  created: new Date(rome("2026-12-21", "09:00") + n * 60_000).toISOString(),
  id: `p${n}`,
  kind: "still",
  media: `m/p${n}.png`,
  num: n,
  title: `Piece ${n}`,
  version: 1,
  ...extra,
});

/** Auto-approves the pieces one after another (each takes the next free slot), answering every reply in order. */
const approveInOrder = async (
  pieceIds: string[],
  replies: { ok: boolean; runAt: string }[] = [],
): Promise<{ ok: boolean; runAt: string }[]> => {
  const [id, ...rest] = pieceIds;
  if (id === undefined) {
    return replies;
  }
  const reply = await body(
    await decide(db, { action: "post", caption: `cap ${id}`, id, when: "auto" }),
  );
  return approveInOrder(rest, [...replies, { ok: reply.ok, runAt: reply.runAt }]);
};
const runTimes = async (pieceIds: string[]) => {
  const replies = await approveInOrder(pieceIds);
  return replies.map((reply) => reply.runAt);
};

const makeThread = async () =>
  body(await threadAction(db, { action: "make", itemIds: ["p1", "p2"] }));
const saveParts = async (threadId: string, parts: Part[]) =>
  body(await threadAction(db, { action: "save", id: threadId, parts }));
const savedParts: Part[] = [
  { itemId: "p2", text: "B" },
  { itemId: null, text: "T" },
];

describe("the feed", () => {
  beforeEach(async () => {
    clock.set(rome("2026-12-21", "10:00"));
    ({ backend: db, t } = testBackend());
    await addMedia("m/p1.png", "m/p2.png", "m/p3.png");
    const seeded = await upsertItems(db, [piece(1), piece(2), piece(3)]);
    if (seeded.status !== 200) {
      throw new Error(`seeding the feed answered ${seeded.status}`);
    }
  });

  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
  });

  describe("drafts from the agent", () => {
    it("refuses drafts whose media was not uploaded", async () => {
      const r = await body(await upsertItems(db, [piece(4, { media: "m/nope.png" })]));
      expect(r.status).toBe(400);
      expect(r.error).toMatch(/not uploaded/u);
    });

    it("accepts drafts with an empty caption and concept notes, or no media at all", async () => {
      const r = await body(
        await upsertItems(db, [
          {
            alts: ["Option A", "Option B"],
            caption: "",
            id: "idea",
            num: 9,
            numbers: "Effect Cluster: before/after diagram",
            source: "my notes",
            version: 1,
          },
        ]),
      );
      expect(r.added).toBe(1);
      await expect(item("idea")).resolves.toMatchObject({
        alts: ["Option A", "Option B"],
        caption: "",
        kind: "text",
        media: null,
        numbers: "Effect Cluster: before/after diagram",
      });
    });

    it("newest first; media goes through the authenticated route", async () => {
      await expect(ids()).resolves.toStrictEqual(["p3", "p2", "p1"]);
      const [newest] = await feed(db);
      expect(newest).toMatchObject({
        media: "/api/media/m/p3.png",
        thumb: "/api/media/m/p3.png",
      });
    });

    it("a new version after an edit request returns the card tagged Updated and closes the request", async () => {
      const e = await body(
        await decide(db, { action: "edit", id: "p1", note: "lighter background" }),
      );
      await expect(item("p1")).resolves.toMatchObject({
        regen: { note: "lighter background", status: "queued" },
      });
      await upsertItems(db, [piece(1, { caption: "New", version: 2 })]);
      await expect(item("p1")).resolves.toMatchObject({ caption: "New", edited: true });
      const r = await requestRow(t, e.requestId);
      expect(r?.status).toBe("done");
    });

    it("sets and clears a quote", async () => {
      await upsertItems(db, [
        piece(1, {
          quote: {
            handle: "EffectTS_",
            name: "Effect",
            text: "hi",
            url: "https://twitter.com/EffectTS_/status/5?s=1",
          },
        }),
      ]);
      await expect(item("p1")).resolves.toHaveProperty("quote", {
        handle: "EffectTS_",
        name: "Effect",
        text: "hi",
        url: "https://x.com/EffectTS_/status/5",
      });
      await upsertItems(db, [piece(1, { quote: null })]);
      await expect(item("p1")).resolves.toHaveProperty("quote", null);
    });
  });

  describe("swipes", () => {
    it("skip, list skipped, restore to the top", async () => {
      await decide(db, { action: "pass", id: "p2" });
      await expect(ids()).resolves.toStrictEqual(["p3", "p1"]);
      const s = await body(await skipped(db, new URL("http://x/api/skipped")));
      expect(s).toMatchObject({ items: [{ id: "p2" }], total: 1 });
      const restored = await restore(db, { id: "p2" });
      expect(restored.status).toBe(200);
      await expect(ids()).resolves.toStrictEqual(["p2", "p3", "p1"]);
      const again = await restore(db, { id: "p2" });
      expect(again.status).toBe(409);
    });

    it("a restored skip is not re-imported by the agent", async () => {
      await upsertItems(
        db,
        [piece(5, { handled: "pass" })].map((p) => ({ ...p, media: "m/p1.png" })),
      );
      await expect(ids()).resolves.not.toContain("p5");
      await restore(db, { id: "p5" });
      await upsertItems(db, [{ ...piece(5, { handled: "pass" }), media: "m/p1.png" }]);
      await expect(ids()).resolves.toContain("p5");
    });

    it("Later sends a card to the back and undo puts it back", async () => {
      const d = await body(await defer(db, { id: "p3" }));
      await expect(ids()).resolves.toStrictEqual(["p2", "p1", "p3"]);
      await defer(db, { id: "p3", prev: null, undo: true });
      await expect(ids()).resolves.toStrictEqual(["p3", "p2", "p1"]);
      expect(d.deferred).toBeTruthy();
    });

    it("undo of a skip brings the card back", async () => {
      await decide(db, { action: "pass", id: "p1" });
      await decide(db, { action: "undo", id: "p1" });
      await expect(ids()).resolves.toContain("p1");
    });

    it("captions over CAPTION_MAX are refused, counted the way X counts", async () => {
      const r = await body(
        await decide(db, { action: "post", caption: "🚀".repeat(141), id: "p1", when: "now" }),
      );
      expect(r.status).toBe(400);
      expect(r.error).toMatch(/over 280/u);
    });

    it("the pulse signature changes when the feed does", async () => {
      const before = await pulse(db);
      await decide(db, { action: "pass", id: "p1" });
      const after = await pulse(db);
      expect(after.feed).not.toBe(before.feed);
    });
  });

  describe("scheduling", () => {
    it("reorder swaps the waiting times", async () => {
      const a = await body(
        await decide(db, { action: "post", caption: "a", id: "p1", when: "auto" }),
      );
      const b = await body(
        await decide(db, { action: "post", caption: "b", id: "p2", when: "auto" }),
      );
      const r = await body(await reorder(db, { ids: [b.requestId, a.requestId] }));
      expect(r.order).toStrictEqual([
        { id: b.requestId, runAt: a.runAt },
        { id: a.requestId, runAt: b.runAt },
      ]);
    });

    it("the spacing set in the app changes the next slot", async () => {
      // Lands at 15:00.
      await decide(db, { action: "post", caption: "a", id: "p1", when: "auto" });
      const nextSlot = async () => new Date(await nextAutoSlot(db)).toISOString();
      await expect(nextSlot()).resolves.toBe(new Date(rome("2026-12-21", "17:30")).toISOString());
      const saved = await saveSettings(db, { spacingMin: 120 });
      expect(saved.status).toBe(200);
      await expect(nextSlot()).resolves.toBe(new Date(rome("2026-12-21", "17:00")).toISOString());
      const refused = await saveSettings(db, { spacingMin: 5 });
      expect(refused.status).toBe(400);
    });

    it("bulk approving 6 posts fills hot-hours slots across days (Europe/Rome, 150 min)", async () => {
      await addMedia(...[4, 5, 6].map((n) => `m/p${n}.png`));
      await upsertItems(
        db,
        [4, 5, 6].map((n) => piece(n)),
      );
      // Morning: first two land today 15:00 and 17:30, then roll to the next days.
      clock.set(rome("2026-12-21", "10:00"));
      const replies = await approveInOrder(["p1", "p2", "p3", "p4", "p5", "p6"]);
      expect(replies.map((reply) => reply.ok)).toStrictEqual([true, true, true, true, true, true]);
      const times = replies.map((reply) => reply.runAt);
      expect(times).toStrictEqual([
        new Date(rome("2026-12-21", "15:00")).toISOString(),
        new Date(rome("2026-12-21", "17:30")).toISOString(),
        new Date(rome("2026-12-22", "15:00")).toISOString(),
        new Date(rome("2026-12-22", "17:30")).toISOString(),
        new Date(rome("2026-12-23", "15:00")).toISOString(),
        new Date(rome("2026-12-23", "17:30")).toISOString(),
      ]);
      // Each decision stores the scheduled time for the Activity UI.
      const requests = await rows(t, "requests");
      const posts = requests.filter((r) => r.kind === "post");
      expect(posts.every((r) => r.scheduleMode === "auto" && r.status === "queued")).toBeTruthy();
      expect(
        posts.map((r) => new Date(must(r.runAt, "post without runAt")).toISOString()).toSorted(),
      ).toStrictEqual(times.toSorted());
    });

    it("bulk approve after 19:00 Rome starts tomorrow; respects an already-scheduled post", async () => {
      await addMedia("m/p4.png", "m/p5.png", "m/p6.png", "m/p7.png");
      await upsertItems(
        db,
        [4, 5, 6, 7].map((n) => piece(n)),
      );
      // Seed an existing auto post tomorrow at 15:00.
      clock.set(rome("2026-12-21", "10:00"));
      const seeded = await body(
        await decide(db, { action: "post", caption: "seed", id: "p1", when: "auto" }),
      );
      expect(seeded.runAt).toBe(new Date(rome("2026-12-21", "15:00")).toISOString());
      // Past today's window: new approvals must not land tonight.
      clock.set(rome("2026-12-21", "20:00"));
      const times = await runTimes(["p2", "p3", "p4", "p5", "p6", "p7"]);
      // Today 15:00 is taken by the seed; next free after 20:00 is tomorrow 17:30 (15:00 of tomorrow is free... wait)
      // occupied: today 15:00. after=20:00+hold → clamp to tomorrow 15:00. Spacing from today 15:00 is fine (24h).
      // So: 22 15:00, 22 17:30, 23 15:00, 23 17:30, 24 15:00, 24 17:30
      expect(times).toStrictEqual([
        new Date(rome("2026-12-22", "15:00")).toISOString(),
        new Date(rome("2026-12-22", "17:30")).toISOString(),
        new Date(rome("2026-12-23", "15:00")).toISOString(),
        new Date(rome("2026-12-23", "17:30")).toISOString(),
        new Date(rome("2026-12-24", "15:00")).toISOString(),
        new Date(rome("2026-12-24", "17:30")).toISOString(),
      ]);
    });

    it("bulk approve mid-window fills remaining today then rolls over", async () => {
      await addMedia("m/p4.png", "m/p5.png", "m/p6.png");
      await upsertItems(
        db,
        [4, 5, 6].map((n) => piece(n)),
      );
      // Inside the window: the first slot rounds to 16:05.
      clock.set(rome("2026-12-21", "16:02"));
      const times = await runTimes(["p1", "p2", "p3", "p4", "p5", "p6"]);
      // 16:05; +150m = 18:35 (in window); +150m = 21:05 → next day 15:00, then 17:30, 15:00, 17:30
      expect(times).toStrictEqual([
        new Date(rome("2026-12-21", "16:05")).toISOString(),
        new Date(rome("2026-12-21", "18:35")).toISOString(),
        new Date(rome("2026-12-22", "15:00")).toISOString(),
        new Date(rome("2026-12-22", "17:30")).toISOString(),
        new Date(rome("2026-12-23", "15:00")).toISOString(),
        new Date(rome("2026-12-23", "17:30")).toISOString(),
      ]);
    });
  });

  describe("edit and batch requests for the agent", () => {
    it("pending, claim and ack", async () => {
      const e = await body(
        await decide(db, {
          action: "edit",
          id: "p1",
          // A script URL, spelled without a literal so the refused value stays exactly "javascript:x".
          images: ["refs/2026-12-21/a.jpg", ["javascript", "x"].join(":")],
          note: "shorter title",
        }),
      );
      const p = await body(await agentPending(db));
      expect(p.requests).toHaveLength(1);
      expect(p.requests[0].payload).toStrictEqual({
        images: ["refs/2026-12-21/a.jpg"],
        piece: 1,
        text: "shorter title",
        title: "Piece 1",
      });
      const claimed = await body(await agentClaim(db, { id: e.requestId }));
      const claimedAgain = await body(await agentClaim(db, { id: e.requestId }));
      expect([claimed.ok, claimedAgain.ok]).toStrictEqual([true, false]);
      const acked = await agentStatus(db, { id: e.requestId, result: "reworked", status: "done" });
      expect(acked.status).toBe(200);
    });

    it("the agent cannot report on posts", async () => {
      const r = await body(
        await decide(db, { action: "post", caption: "x", id: "p1", when: "now" }),
      );
      const reported = await agentStatus(db, { id: r.requestId, status: "posted" });
      expect(reported.status).toBe(409);
    });
  });

  describe("threads", () => {
    it("make and save", async () => {
      const m = await makeThread();
      expect(m.thread.parts.map((p: Part) => p.text)).toStrictEqual(["Caption 1", "Caption 2"]);
      await expect(ids()).resolves.toStrictEqual([`thread:${m.thread.threadId}`, "p3", "p2", "p1"]);
      await expect(item("p1")).resolves.toMatchObject({ inThread: "draft" });
      const s = await saveParts(m.thread.threadId, savedParts);
      expect(s.thread.parts.map((p: Part) => [p.itemId, p.text])).toStrictEqual([
        ["p2", "B"],
        [null, "T"],
      ]);
      const twice = await saveParts(m.thread.threadId, [
        { itemId: "p2", text: "B" },
        { itemId: "p2", text: "B" },
      ]);
      expect(twice.error).toMatch(/twice/u);
    });

    it("skip and undo a saved thread", async () => {
      const m = await makeThread();
      await saveParts(m.thread.threadId, savedParts);
      await threadAction(db, { action: "skip", id: m.thread.threadId });
      await expect(ids()).resolves.toStrictEqual(["p3", "p2", "p1"]);
      await threadAction(db, { action: "undoskip", id: m.thread.threadId });
      await expect(firstId()).resolves.toBe(`thread:${m.thread.threadId}`);
    });

    it("the agent drafts a thread by piece numbers and splits it back", async () => {
      const r = await body(
        await agentThread(db, {
          id: "launch",
          parts: [{ num: 1, text: "one" }, { text: "two" }, { num: 77, text: "missing" }],
          title: "Launch",
        }),
      );
      expect(r.skipped).toStrictEqual([{ num: 77, why: "not in the feed yet" }]);
      expect(r.thread.parts.map((p: Part) => p.text)).toStrictEqual(["one", "two"]);
      await agentThreadSplit(db, { id: "launch" });
      await expect(item("p1")).resolves.toMatchObject({ caption: "one" });
      await expect(ids()).resolves.not.toContain("thread:launch");
    });
  });

  describe("owner session", () => {
    it("signs, verifies and expires", () => {
      process.env.SESSION_SECRET = "x".repeat(40);
      const s = makeSession(1000);
      expect(verifySession(s.value, 2000)).toBeTruthy();
      expect(verifySession(s.value, 1000 + 31 * 86_400e3)).toBeFalsy();
      expect(
        verifySession(
          s.value.replace(/.$/u, (c) => (c === "A" ? "B" : "A")),
          2000,
        ),
      ).toBeFalsy();
      expect(verifySession("owner.99999999999999.abc", 2000)).toBeFalsy();
    });

    it("compares secrets by value and length", () => {
      expect(safeEqual("a", "a")).toBeTruthy();
      expect(safeEqual("a", "ab")).toBeFalsy();
    });
  });
});
