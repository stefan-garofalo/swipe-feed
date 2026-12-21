// Who may call a public Convex function: the server secret for the Next.js server, a view token for the phone's live
// queries (owner tokens are tests/owner.test.ts).
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import { SERVER_SECRET, testApp } from "./support/app";
import { clock, rome, seedPieces, viewTokenFor } from "./support/convex";

const NOW = rome("2026-12-21", "10:00");

describe("Convex auth boundaries", () => {
  beforeEach(() => {
    clock.set(NOW);
  });

  afterEach(() => {
    clock.reset();
  });

  it("refuses a wrong server secret", async () => {
    const { t } = testApp();
    await expect(t.query(api.feed.cards, { secret: "x".repeat(40) })).rejects.toThrow(
      /server secret required/u,
    );
    await expect(
      t.mutation(api.feed.decide, {
        body: { action: "pass", id: "p1" },
        cfg: {
          appUrl: "",
          captionMax: 280,
          holdMs: 0,
          spacingDefault: 150,
          timeZone: "UTC",
          windowEnd: 1,
          windowStart: 0,
        },
        secret: "",
      }),
    ).rejects.toThrow(/server secret required/u);
  });

  it("refuses an expired or tampered view token", async () => {
    const { t } = testApp();
    const past = NOW - 1000;
    const signature = createHmac("sha256", SERVER_SECRET)
      .update(`swipe-feed view:${past}`)
      .digest("base64url");
    await expect(t.query(api.live.feed, { token: `${past}.${signature}` })).rejects.toThrow(
      /view token expired/u,
    );
    await expect(t.query(api.live.activity, { token: `${viewTokenFor(NOW)}x` })).rejects.toThrow(
      /bad view token/u,
    );
  });

  it("a view token reads the live feed, the Activity list and a card's details", async () => {
    const { t } = testApp();
    await seedPieces(t, 2);
    const token = viewTokenFor(NOW);
    const live = await t.query(api.live.feed, { token });
    expect(live.items.map((card) => card.id)).toStrictEqual(["p2", "p1"]);
    expect(live.xAccount).toStrictEqual({
      canRefresh: false,
      canUploadMedia: false,
      connected: false,
      expiresAt: null,
      needsReconnect: null,
      scopes: [],
      username: null,
    });
    await expect(t.query(api.live.activity, { token })).resolves.toStrictEqual([]);
    await expect(t.query(api.live.detail, { itemId: "p1", token })).resolves.toMatchObject({
      item: { id: "p1", where: "queue" },
      request: null,
      thread: null,
    });
  });

  it("the live feed tells the phone about the connected X account", async () => {
    const { t } = testApp();
    await t.mutation(api.kv.set, {
      k: "x_oauth",
      secret: SERVER_SECRET,
      v: {
        access: "sealed",
        expiresAt: NOW + 3_600_000,
        refresh: "sealed-refresh",
        scope: "tweet.read tweet.write media.write offline.access",
        username: "stefangarofalo",
      },
    });
    const live = await t.query(api.live.feed, { token: viewTokenFor(NOW) });
    expect(live.xAccount).toStrictEqual({
      canRefresh: true,
      canUploadMedia: true,
      connected: true,
      expiresAt: new Date(NOW + 3_600_000).toISOString(),
      needsReconnect: null,
      scopes: ["tweet.read", "tweet.write", "media.write", "offline.access"],
      username: "stefangarofalo",
    });
  });
});
