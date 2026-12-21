// Convex publish cron (`handoff.sweep` → `kickPublish`): resolves the app origin and POSTs /api/cron/publish with the
// server secret so due posts publish without a Vercel every-5-minutes cron.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { APP_URL_KEY } from "../convex/lib/handoff";
import { SERVER_SECRET, testApp } from "./support/app";
import type { TestConvex } from "./support/app";
import { ownerTokenFor, seedPieces } from "./support/convex";
import { runScheduled } from "./support/webhooks";

interface Sent {
  readonly headers: Headers;
  readonly method: string;
  readonly url: string;
}

const fakeFetch = () => {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    const request = new Request(url, init);
    sent.push({ headers: request.headers, method: request.method, url: request.url });
    return Promise.resolve(new Response(null, { status: 200 }));
  });
  return { sent };
};

describe("Convex publish cron", () => {
  let t: TestConvex;
  let sent: Sent[];

  beforeEach(async () => {
    process.env.CONVEX_SERVER_SECRET = SERVER_SECRET;
    Reflect.deleteProperty(process.env, "APP_URL");
    Reflect.deleteProperty(process.env, "SWIPE_FEED_URL");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    ({ sent } = fakeFetch());
    ({ t } = testApp());
    await seedPieces(t, 1);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    Reflect.deleteProperty(process.env, "APP_URL");
    Reflect.deleteProperty(process.env, "SWIPE_FEED_URL");
  });

  it("POSTs /api/cron/publish with CONVEX_SERVER_SECRET when APP_URL is set", async () => {
    process.env.APP_URL = "https://feed.example/";
    await expect(t.mutation(internal.handoff.sweep, {})).resolves.toBe(1);
    await runScheduled(t);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      method: "POST",
      url: "https://feed.example/api/cron/publish",
    });
    expect(sent[0]?.headers.get("authorization")).toBe(`Bearer ${SERVER_SECRET}`);
  });

  it("falls back to SWIPE_FEED_URL, then the origin remembered from a phone write", async () => {
    process.env.SWIPE_FEED_URL = "https://swipe.example";
    await expect(t.mutation(internal.handoff.sweep, {})).resolves.toBe(1);
    await runScheduled(t);
    expect(sent.map((row) => row.url)).toStrictEqual(["https://swipe.example/api/cron/publish"]);

    sent.length = 0;
    Reflect.deleteProperty(process.env, "SWIPE_FEED_URL");
    await t.mutation(api.owner.decide, {
      body: { action: "post", caption: "cap", id: "p1", when: "auto" },
      token: ownerTokenFor(),
    });
    await expect(t.query(internal.handoff.rememberedUrl, {})).resolves.toBe("https://feed.example");
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("kv")
        .withIndex("byK", (q) => q.eq("k", APP_URL_KEY))
        .unique();
      expect(row?.v).toBe("https://feed.example");
    });
    sent.length = 0;
    await expect(t.mutation(internal.handoff.sweep, {})).resolves.toBe(1);
    await runScheduled(t);
    expect(
      sent.filter((row) => row.url.endsWith("/api/cron/publish")).map((row) => row.url),
    ).toStrictEqual(["https://feed.example/api/cron/publish"]);
  });

  it("skips when no origin is known", async () => {
    await expect(t.mutation(internal.handoff.sweep, {})).resolves.toBe(0);
    expect(sent).toStrictEqual([]);
  });
});
