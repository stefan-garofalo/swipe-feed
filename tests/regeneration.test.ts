import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import { liveToken } from "@/lib/auth";
import type { Backend } from "@/lib/backend";
import { decide, feed, upsertItems } from "@/lib/feed/items";
import { activity, agentClaim, agentStatus } from "@/lib/feed/requests";
import type { JsonRecord } from "@/lib/json";
import { addMedia, body, clock, rome, SERVER_SECRET, testBackend } from "./helpers";
import type { TestConvex } from "./helpers";

let backend: Backend;
let t: TestConvex;

const piece = (num: number, extra: JsonRecord = {}) => ({
  caption: `Caption ${num}`,
  created: new Date(rome("2026-12-21", "09:00") + num * 60_000).toISOString(),
  id: `p${num}`,
  kind: "still",
  media: `m/p${num}.png`,
  num,
  title: `Piece ${num}`,
  version: 1,
  ...extra,
});

const card = async (id: string) => {
  const cards = await feed(backend);
  return cards.find((item) => item.id === id);
};
const ids = async () => {
  const cards = await feed(backend);
  return cards.map((item) => item.id);
};
const firstId = async () => {
  const list = await ids();
  return list[0];
};

const sendBack = async (id = "p1", note = "lighter background") =>
  body(await decide(backend, { action: "edit", id, note }));

describe("regeneration", () => {
  beforeEach(async () => {
    clock.set(rome("2026-12-21", "10:00"));
    ({ backend, t } = testBackend());
    await addMedia(t, "m/p1.png", "m/p2.png", "m/p3.png", "m/p1b.png");
    await upsertItems(backend, [piece(1), piece(2), piece(3)]);
  });

  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
  });

  describe("a card sent back for regeneration", () => {
    it("stays in the feed, last, with the guidance note and a live status", async () => {
      const sent = await sendBack("p3");
      await expect(ids()).resolves.toStrictEqual(["p2", "p1", "p3"]);
      const regenerating = await card("p3");
      expect(regenerating?.regen).toMatchObject({
        note: "lighter background",
        requestId: sent.requestId,
        status: "queued",
      });
    });

    it("shows In progress once the agent claims it, live through the view query", async () => {
      const sent = await sendBack();
      await agentClaim(backend, { id: sent.requestId });
      const { token } = liveToken();
      const live = await t.query(api.live.feed, { token });
      expect(live.items.find((item) => item.id === "p1")?.regen?.status).toBe("claimed");
    });
  });

  describe("a regenerated card comes back to the top of the swipe queue", () => {
    it("when the agent marks the request done without a new version", async () => {
      const sent = await sendBack();
      clock.advance(60_000);
      const reported = await agentStatus(backend, {
        id: sent.requestId,
        result: "reworked",
        status: "done",
      });
      expect(reported.status).toBe(200);
      await expect(firstId()).resolves.toBe("p1");
      await expect(card("p1")).resolves.toMatchObject({ edited: true, regen: null });
    });

    it("when the agent republishes the same version after picking the request up", async () => {
      const sent = await sendBack();
      await agentClaim(backend, { id: sent.requestId });
      clock.advance(60_000);
      const synced = await body(await upsertItems(backend, [piece(1)]));
      expect(synced.landed).toBe(1);
      await expect(firstId()).resolves.toBe("p1");
      await expect(card("p1")).resolves.toMatchObject({ edited: true });
    });

    it("when the agent republishes a new version", async () => {
      await sendBack();
      clock.advance(60_000);
      await upsertItems(backend, [
        piece(1, { caption: "New take", media: "m/p1b.png", version: 2 }),
      ]);
      await expect(firstId()).resolves.toBe("p1");
      await expect(card("p1")).resolves.toMatchObject({
        caption: "New take",
        edited: true,
        regen: null,
        version: 2,
      });
    });

    it("but an unchanged publish --all before anyone picked it up keeps the request open", async () => {
      await sendBack();
      const synced = await body(await upsertItems(backend, [piece(1), piece(2)]));
      expect(synced.landed).toBe(0);
      const open = await card("p1");
      expect(open?.regen?.status).toBe("queued");
    });

    it("and the request row in Activity opens that card", async () => {
      const sent = await sendBack();
      await agentStatus(backend, { id: sent.requestId, status: "done" });
      const requests = await activity(backend);
      const row = requests.find((request) => request.id === sent.requestId);
      expect(row).toMatchObject({ itemId: "p1", kind: "edit", status: "done" });
      const detail = await backend.query(api.feed.detail, { requestId: sent.requestId });
      expect(detail.item).toMatchObject({ caption: "Caption 1", id: "p1", where: "queue" });
    });
  });

  describe("detail for every kind of Activity row", () => {
    it("opens a scheduled post's card and a batch request without an item", async () => {
      const posted = await body(
        await decide(backend, { action: "post", caption: "hello", id: "p2", when: "auto" }),
      );
      const batch = await backend.mutation(api.requests.batch, {
        count: 5,
        images: null,
        text: "ideas about Effect",
      });
      const scheduled = await backend.query(api.feed.detail, { requestId: posted.requestId });
      const batchDetail = await backend.query(api.feed.detail, {
        requestId: "requestId" in batch ? batch.requestId : "",
      });
      expect(scheduled.item).toMatchObject({ id: "p2", where: "scheduled" });
      expect(batchDetail).toMatchObject({
        item: null,
        request: { kind: "batch", payload: { count: 5, text: "ideas about Effect" } },
      });
    });
  });

  describe("Convex auth boundaries", () => {
    it("refuses a wrong server secret", async () => {
      await expect(t.query(api.feed.cards, { secret: "x".repeat(40) })).rejects.toThrow(
        /server secret required/u,
      );
    });

    it("refuses an expired or tampered view token", async () => {
      const past = Date.now() - 1000;
      const signature = createHmac("sha256", SERVER_SECRET)
        .update(`swipe-feed view:${past}`)
        .digest("base64url");
      await expect(t.query(api.live.feed, { token: `${past}.${signature}` })).rejects.toThrow(
        /expired/u,
      );
      const { token } = liveToken();
      await expect(t.query(api.live.feed, { token: `${token}x` })).rejects.toThrow(
        /bad view token/u,
      );
    });
  });
});
