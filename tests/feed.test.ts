import { api } from "@convex/_generated/api";
import type { Json, JsonObject } from "@convex/lib/json";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeSession, safeEqual, verifySession } from "@/server/features/auth/tokens";
import {
  cards,
  decide,
  defer,
  feedPage,
  pulse,
  restore,
  skipped,
  upsert,
} from "@/server/features/feed/operations";
import { decideRoute, deferRoute } from "@/server/features/feed/routes";
import { activityRoute, batchRoute } from "@/server/features/requests/routes";
import { claim, pending, reorder, report } from "@/server/features/requests/operations";
import { nextAutoSlot, saveSettings } from "@/server/features/schedule/operations";
import { nextSlotRoute, settingsRoute } from "@/server/features/schedule/routes";
import { liveTokenRoute, loginRoute, logoutRoute } from "@/server/features/session/routes";
import { putThread, splitThread, threadAction } from "@/server/features/threads/operations";
import { BackgroundQueue } from "@/server/platform/effect/background-queue";
import { fakeServer, OWNER_PASSCODE, SERVER_SECRET, testApp } from "./support/app";
import type { SeenRequest, TestApp, TestConvex } from "./support/app";
import { addMedia as storeMedia, clock, rome, rows } from "./support/convex";
import { ownerRequest, read, refusal, request, runFeed } from "./support/feed";
import { fakeX, must, requestRow, runPublishing } from "./support/publish";

interface Part extends JsonObject {
  readonly itemId: string | null;
  readonly text: string;
}

let app: TestApp;
let t: TestConvex;
let run: ReturnType<typeof runFeed>;
let refused: ReturnType<typeof refusal>;

const item = async (id: string) => {
  const list = await run(cards);
  return list.find((card) => card.id === id);
};
const ids = async () => {
  const list = await run(cards);
  return list.map((card) => card.id);
};
const firstId = async () => {
  const list = await ids();
  return list[0];
};
const addMedia = (...keys: string[]) => storeMedia(t, ...keys);
const piece = (n: number, extra: Readonly<Record<string, Json>> = {}) => ({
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
const upsertItems = (items: Json) => run(upsert(items));

/** Auto-approves the pieces one after another (each takes the next free slot), answering every reply in order. */
const approveInOrder = async (
  pieceIds: string[],
  replies: { ok: boolean; runAt: string | null | undefined }[] = [],
): Promise<{ ok: boolean; runAt: string | null | undefined }[]> => {
  const [id, ...rest] = pieceIds;
  if (id === undefined) {
    return replies;
  }
  const reply = await run(decide({ action: "post", caption: `cap ${id}`, id, when: "auto" }));
  return await approveInOrder(rest, [...replies, { ok: reply.ok, runAt: reply.runAt }]);
};
const runTimes = async (pieceIds: string[]) => {
  const replies = await approveInOrder(pieceIds);
  return replies.map((reply) => reply.runAt);
};

const makeThread = async () => {
  const made = await run(threadAction({ action: "make", itemIds: ["p1", "p2"] }));
  return must(made.thread, "make answered no thread");
};
const saveParts = (threadId: string, parts: Part[]) =>
  threadAction({ action: "save", id: threadId, parts });
const savedParts: Part[] = [
  { itemId: "p2", text: "B" },
  { itemId: null, text: "T" },
];
const iso = (ms: number) => new Date(ms).toISOString();

const login = async (passcode: string, headers: Readonly<Record<string, string>> = {}) =>
  await run(
    loginRoute(request("/api/auth/login", { body: JSON.stringify({ passcode }), headers }), {}),
  );
const loginFails = async () => {
  const row = await t.query(api.kv.get, { k: "login_fail", secret: SERVER_SECRET });
  return row?.v;
};
const decodeTokens = Schema.decodeUnknownSync(
  Schema.Struct({
    convexUrl: Schema.String,
    expiresAt: Schema.String,
    ownerToken: Schema.String,
    token: Schema.String,
  }),
);
const sortedText = (values: readonly (string | null | undefined)[]) =>
  values.map(String).toSorted((left, right) => left.localeCompare(right));

describe("the feed", () => {
  beforeEach(async () => {
    clock.set(rome("2026-12-21", "10:00"));
    app = testApp();
    ({ t } = app);
    run = runFeed(app);
    refused = refusal(app);
    await addMedia("m/p1.png", "m/p2.png", "m/p3.png");
    await upsertItems([piece(1), piece(2), piece(3)]);
  });

  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
  });

  describe("drafts from the agent", () => {
    it("refuses drafts whose media was not uploaded", async () => {
      const r = await refused(upsert([piece(4, { media: "m/nope.png" })]));
      expect(r.status).toBe(400);
      expect(r.error).toMatch(/not uploaded/u);
    });

    it("accepts drafts with an empty caption and concept notes, or no media at all", async () => {
      const r = await upsertItems([
        {
          alts: ["Option A", "Option B"],
          caption: "",
          id: "idea",
          num: 9,
          numbers: "Effect Cluster: before/after diagram",
          source: "my notes",
          version: 1,
        },
      ]);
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
      const [newest] = await run(cards);
      expect(newest).toMatchObject({
        media: "/api/media/m/p3.png",
        thumb: "/api/media/m/p3.png",
      });
    });

    it("a new version after an edit request returns the card tagged Updated and closes the request", async () => {
      const e = await run(decide({ action: "edit", id: "p1", note: "lighter background" }));
      await expect(item("p1")).resolves.toMatchObject({
        regen: { note: "lighter background", status: "queued" },
      });
      const keep = { action: "keep" as const, reason: "unmentioned" };
      const rewrite = { action: "rewrite" as const, reason: "new caption" };
      await upsertItems([
        piece(1, {
          caption: "New",
          changePlan: {
            alts: [],
            aspect: keep,
            caption: rewrite,
            image: keep,
            kind: keep,
            numbers: keep,
            quote: keep,
            source: keep,
            thumb: keep,
            title: keep,
          },
          version: 2,
        }),
      ]);
      await expect(item("p1")).resolves.toMatchObject({ caption: "New", edited: true });
      const r = await requestRow(t, must(e.requestId, "edit answered no request id"));
      expect(r?.status).toBe("done");
    });

    it("sets and clears a quote", async () => {
      await upsertItems([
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
      await upsertItems([piece(1, { quote: null })]);
      await expect(item("p1")).resolves.toHaveProperty("quote", null);
    });

    it("saves a brand-new draft's quote on the first insert", async () => {
      const r = await upsertItems([
        piece(4, {
          media: null,
          quote: {
            handle: "EffectTS_",
            name: "Effect",
            text: "hi",
            url: "https://twitter.com/EffectTS_/status/5?s=1",
          },
        }),
      ]);
      expect(r).toMatchObject({ added: 1, updated: 0 });
      await expect(item("p4")).resolves.toHaveProperty("quote", {
        handle: "EffectTS_",
        name: "Effect",
        text: "hi",
        url: "https://x.com/EffectTS_/status/5",
      });
    });

    it.each<[string, Readonly<Record<string, Json>>]>([
      ["absent", {}],
      ["null", { quote: null }],
      ["not an object", { quote: "https://x.com/EffectTS_/status/5" }],
      ["not an X post link", { quote: { text: "hi", url: "https://example.com/post" } }],
    ])("a brand-new draft has no quote when it is %s", async (_case, extra) => {
      const r = await upsertItems([piece(4, { media: null, ...extra })]);
      expect(r.added).toBe(1);
      await expect(item("p4")).resolves.toHaveProperty("quote", null);
    });

    it("tells the owner's devices about new drafts without failing the upsert when push is off", async () => {
      await addMedia("m/p4.png");
      const r = await upsertItems([piece(4)]);
      expect(r).toMatchObject({ added: 1, landed: 0 });
      await expect(firstId()).resolves.toBe("p4");
    });
  });

  describe("swipes", () => {
    it("skip, list skipped, restore to the top", async () => {
      await run(decide({ action: "pass", id: "p2" }));
      await expect(ids()).resolves.toStrictEqual(["p3", "p1"]);
      const s = await run(skipped(0));
      expect(s).toMatchObject({ items: [{ id: "p2" }], total: 1 });
      await run(restore("p2"));
      await expect(ids()).resolves.toStrictEqual(["p2", "p3", "p1"]);
      const again = await refused(restore("p2"));
      expect(again.status).toBe(409);
    });

    it("a restored skip is not re-imported by the agent", async () => {
      await upsertItems([{ ...piece(5, { handled: "pass" }), media: "m/p1.png" }]);
      await expect(ids()).resolves.not.toContain("p5");
      await run(restore("p5"));
      await upsertItems([{ ...piece(5, { handled: "pass" }), media: "m/p1.png" }]);
      await expect(ids()).resolves.toContain("p5");
    });

    it("Later sends a card to the back and undo puts it back", async () => {
      const d = await run(defer({ id: "p3" }));
      await expect(ids()).resolves.toStrictEqual(["p2", "p1", "p3"]);
      await run(defer({ id: "p3", prev: null, undo: true }));
      await expect(ids()).resolves.toStrictEqual(["p3", "p2", "p1"]);
      expect(d.deferred).toBeTruthy();
    });

    it("undo of a skip brings the card back", async () => {
      await run(decide({ action: "pass", id: "p1" }));
      await run(decide({ action: "undo", id: "p1" }));
      await expect(ids()).resolves.toContain("p1");
    });

    it("captions over CAPTION_MAX are refused, counted the way X counts", async () => {
      const r = await refused(
        decide({ action: "post", caption: "🚀".repeat(141), id: "p1", when: "now" }),
      );
      expect(r.status).toBe(400);
      expect(r.error).toMatch(/over 280/u);
    });

    it("the pulse signature changes when the feed does", async () => {
      const before = await run(pulse);
      await run(decide({ action: "pass", id: "p1" }));
      const after = await run(pulse);
      expect(after.feed).not.toBe(before.feed);
      expect(after.webhook).toBeFalsy();
    });
  });

  describe("what the app loads", () => {
    it("GET /api/feed answers the cards with status, schedule and the X account", async () => {
      const page = await run(feedPage);
      expect(page.items.map((card) => card.id)).toStrictEqual(["p3", "p2", "p1"]);
      expect(page).toMatchObject({
        blobAccess: "private",
        captionMax: 280,
        convexUrl: "https://convex.example",
        schedule: { holdSeconds: 30, spacingMin: 150, window: "15:00-19:00 Europe/Rome" },
        webhook: false,
        x: { connected: false, dryRun: false },
      });
    });

    it("GET /api/activity answers the requests, the agent's last check-in and the schedule", async () => {
      await run(decide({ action: "edit", id: "p1", note: "warmer" }));
      const answered = await read(
        await run(activityRoute(await ownerRequest(app, "/api/activity"), {})),
      );
      expect(answered).toMatchObject({
        body: {
          agent: null,
          requests: [{ itemId: "p1", kind: "edit" }],
          schedule: { spacingRange: [30, 360] },
        },
        status: 200,
      });
    });

    it("GET /api/next-slot answers the slot Schedule would pick", async () => {
      const answered = await read(
        await run(nextSlotRoute(await ownerRequest(app, "/api/next-slot"), {})),
      );
      expect(answered).toMatchObject({
        body: { at: iso(rome("2026-12-21", "15:00")) },
        status: 200,
      });
    });
  });

  describe("scheduling", () => {
    it("reorder swaps the waiting times", async () => {
      const a = await run(decide({ action: "post", caption: "a", id: "p1", when: "auto" }));
      const b = await run(decide({ action: "post", caption: "b", id: "p2", when: "auto" }));
      const r = await run(reorder([must(b.requestId, "b"), must(a.requestId, "a")]));
      expect(r.order).toStrictEqual([
        { id: b.requestId, runAt: a.runAt },
        { id: a.requestId, runAt: b.runAt },
      ]);
    });

    it("the spacing set in the app changes the next slot", async () => {
      // Lands at 15:00.
      await run(decide({ action: "post", caption: "a", id: "p1", when: "auto" }));
      const nextSlot = async () => iso(await run(nextAutoSlot));
      await expect(nextSlot()).resolves.toBe(iso(rome("2026-12-21", "17:30")));
      const saved = await run(saveSettings(120));
      expect(saved).toMatchObject({ ok: true, schedule: { spacingMin: 120 }, spacingMin: 120 });
      await expect(nextSlot()).resolves.toBe(iso(rome("2026-12-21", "17:00")));
      const refusedSpacing = await refused(saveSettings(5));
      expect(refusedSpacing).toStrictEqual({
        error: "spacingMin must be a whole number from 30 to 360",
        status: 400,
      });
    });

    it("bulk approving 6 posts fills hot-hours slots across days (Europe/Rome, 150 min)", async () => {
      await addMedia(...[4, 5, 6].map((n) => `m/p${n}.png`));
      await upsertItems([4, 5, 6].map((n) => piece(n)));
      // Morning: first two land today 15:00 and 17:30, then roll to the next days.
      clock.set(rome("2026-12-21", "10:00"));
      const replies = await approveInOrder(["p1", "p2", "p3", "p4", "p5", "p6"]);
      expect(replies.map((reply) => reply.ok)).toStrictEqual([true, true, true, true, true, true]);
      const times = replies.map((reply) => reply.runAt);
      expect(times).toStrictEqual([
        iso(rome("2026-12-21", "15:00")),
        iso(rome("2026-12-21", "17:30")),
        iso(rome("2026-12-22", "15:00")),
        iso(rome("2026-12-22", "17:30")),
        iso(rome("2026-12-23", "15:00")),
        iso(rome("2026-12-23", "17:30")),
      ]);
      // Each decision stores the scheduled time for the Activity UI.
      const requests = await rows(t, "requests");
      const posts = requests.filter((r) => r.kind === "post");
      expect(posts.every((r) => r.scheduleMode === "auto" && r.status === "queued")).toBeTruthy();
      expect(sortedText(posts.map((r) => iso(must(r.runAt, "post without runAt"))))).toStrictEqual(
        sortedText(times),
      );
    });

    it("bulk approve after 19:00 Rome starts tomorrow; respects an already-scheduled post", async () => {
      await addMedia("m/p4.png", "m/p5.png", "m/p6.png", "m/p7.png");
      await upsertItems([4, 5, 6, 7].map((n) => piece(n)));
      // Seed an existing auto post today at 15:00.
      clock.set(rome("2026-12-21", "10:00"));
      const seeded = await run(decide({ action: "post", caption: "seed", id: "p1", when: "auto" }));
      expect(seeded.runAt).toBe(iso(rome("2026-12-21", "15:00")));
      // Past today's window: new approvals must not land tonight. After 20:00 + hold the next slot is tomorrow 15:00
      // (24 h after the seed), then every 150 minutes inside the window.
      clock.set(rome("2026-12-21", "20:00"));
      const times = await runTimes(["p2", "p3", "p4", "p5", "p6", "p7"]);
      expect(times).toStrictEqual([
        iso(rome("2026-12-22", "15:00")),
        iso(rome("2026-12-22", "17:30")),
        iso(rome("2026-12-23", "15:00")),
        iso(rome("2026-12-23", "17:30")),
        iso(rome("2026-12-24", "15:00")),
        iso(rome("2026-12-24", "17:30")),
      ]);
    });

    it("bulk approve mid-window fills remaining today then rolls over", async () => {
      await addMedia("m/p4.png", "m/p5.png", "m/p6.png");
      await upsertItems([4, 5, 6].map((n) => piece(n)));
      // Inside the window: the first slot rounds to 16:05.
      clock.set(rome("2026-12-21", "16:02"));
      const times = await runTimes(["p1", "p2", "p3", "p4", "p5", "p6"]);
      // 16:05; +150m = 18:35 (in window); +150m = 21:05 → next day 15:00, then 17:30, 15:00, 17:30
      expect(times).toStrictEqual([
        iso(rome("2026-12-21", "16:05")),
        iso(rome("2026-12-21", "18:35")),
        iso(rome("2026-12-22", "15:00")),
        iso(rome("2026-12-22", "17:30")),
        iso(rome("2026-12-23", "15:00")),
        iso(rome("2026-12-23", "17:30")),
      ]);
    });
  });

  describe("edit and batch requests for the agent", () => {
    it("pending, claim and ack", async () => {
      const e = await run(
        decide({
          action: "edit",
          id: "p1",
          // A script URL, spelled without a literal so the refused value stays exactly "javascript:x".
          images: ["refs/2026-12-21/a.jpg", ["javascript", "x"].join(":")],
          note: "shorter title",
        }),
      );
      const requestId = must(e.requestId, "edit answered no request id");
      const p = await run(pending);
      expect(p.requests).toHaveLength(1);
      expect(p.requests[0]?.payload).toMatchObject({
        images: ["refs/2026-12-21/a.jpg"],
        piece: 1,
        planRequired: true,
        text: "shorter title",
        title: "Piece 1",
      });
      expect(p.requests[0]?.payload).toHaveProperty("baseline");
      const claimed = await run(claim(requestId));
      const claimedAgain = await run(claim(requestId));
      expect([claimed.ok, claimedAgain.ok]).toStrictEqual([true, false]);
      await expect(
        run(report({ id: requestId, result: "reworked", status: "done" })),
      ).resolves.toMatchObject({ ok: true });
    });

    it("the agent cannot report on posts", async () => {
      const r = await run(decide({ action: "post", caption: "x", id: "p1", when: "now" }));
      const reported = await refused(report({ id: must(r.requestId, "post"), status: "posted" }));
      expect(reported.status).toBe(409);
    });
  });

  describe("threads", () => {
    it("make and save", async () => {
      const m = await makeThread();
      expect(m.parts.map((p) => p.text)).toStrictEqual(["Caption 1", "Caption 2"]);
      await expect(ids()).resolves.toStrictEqual([`thread:${m.threadId}`, "p3", "p2", "p1"]);
      await expect(item("p1")).resolves.toMatchObject({ inThread: "draft" });
      const s = await run(saveParts(m.threadId, savedParts));
      expect(
        must(s.thread, "save answered no thread").parts.map((p) => [p.itemId, p.text]),
      ).toStrictEqual([
        ["p2", "B"],
        [null, "T"],
      ]);
      const twice = await refused(
        saveParts(m.threadId, [
          { itemId: "p2", text: "B" },
          { itemId: "p2", text: "B" },
        ]),
      );
      expect(twice.error).toMatch(/twice/u);
    });

    it("skip and undo a saved thread", async () => {
      const m = await makeThread();
      await run(saveParts(m.threadId, savedParts));
      await run(threadAction({ action: "skip", id: m.threadId }));
      await expect(ids()).resolves.toStrictEqual(["p3", "p2", "p1"]);
      await run(threadAction({ action: "undoskip", id: m.threadId }));
      await expect(firstId()).resolves.toBe(`thread:${m.threadId}`);
    });

    it("the agent drafts a thread by piece numbers and splits it back", async () => {
      const r = await run(
        putThread({
          id: "launch",
          parts: [{ num: 1, text: "one" }, { text: "two" }, { num: 77, text: "missing" }],
          title: "Launch",
        }),
      );
      expect(r.skipped).toStrictEqual([{ num: 77, why: "not in the feed yet" }]);
      expect(must(r.thread, "put answered no thread").parts.map((p) => p.text)).toStrictEqual([
        "one",
        "two",
      ]);
      await run(splitThread("launch"));
      await expect(item("p1")).resolves.toMatchObject({ caption: "one" });
      await expect(ids()).resolves.not.toContain("thread:launch");
    });
  });

  describe("owner session", () => {
    const secret = "x".repeat(40);

    it("signs, verifies and expires", () => {
      const s = makeSession(secret, 1000);
      expect(verifySession(s.value, secret, 2000)).toBeTruthy();
      expect(verifySession(s.value, secret, 1000 + 31 * 86_400e3)).toBeFalsy();
      expect(
        verifySession(
          s.value.replace(/.$/u, (c) => (c === "A" ? "B" : "A")),
          secret,
          2000,
        ),
      ).toBeFalsy();
      expect(verifySession("owner.99999999999999.abc", secret, 2000)).toBeFalsy();
    });

    it("compares secrets by value and length", () => {
      expect(safeEqual("a", "a")).toBeTruthy();
      expect(safeEqual("a", "ab")).toBeFalsy();
    });

    it("owner routes refuse a missing session and a cross-site write", async () => {
      const anonymous = await read(
        await run(deferRoute(request("/api/defer", { body: "{}" }), {})),
      );
      expect(anonymous).toStrictEqual({ body: { error: "sign in required" }, status: 401 });
      const crossSite = await read(
        await run(
          deferRoute(
            await ownerRequest(app, "/api/defer", {
              body: JSON.stringify({ id: "p3" }),
              headers: { origin: "https://evil.example" },
            }),
            {},
          ),
        ),
      );
      expect(crossSite).toStrictEqual({
        body: { error: "cross-site request refused" },
        status: 403,
      });
      await expect(ids()).resolves.toStrictEqual(["p3", "p2", "p1"]);
    });

    it("sign-in refuses another site and counts a wrong passcode", async () => {
      const crossSite = await login(OWNER_PASSCODE, { origin: "https://evil.example" });
      expect(crossSite.status).toBe(403);
      const wrong = await read(await login("not the passcode"));
      expect(wrong).toStrictEqual({ body: { error: "Wrong passcode" }, status: 401 });
      await expect(loginFails()).resolves.toMatchObject({ n: 1 });
    });

    it("the right passcode sets an HttpOnly session cookie and resets the count", async () => {
      await login("not the passcode");
      const ok = await login(OWNER_PASSCODE);
      expect(ok.status).toBe(200);
      expect(ok.headers.get("set-cookie")).toMatch(
        /^sf_session=owner\.\d+\.\S+; Path=\/; Expires=.+; HttpOnly; Secure; SameSite=Lax$/u,
      );
      await expect(loginFails()).resolves.toMatchObject({ n: 0 });
    });

    it("ten wrong passcodes in 15 minutes lock sign-in until the window ends", async () => {
      await t.mutation(api.kv.set, {
        k: "login_fail",
        secret: SERVER_SECRET,
        v: { n: 10, since: Date.now() },
      });
      const locked = await read(await login(OWNER_PASSCODE));
      expect(locked).toStrictEqual({
        body: { error: "Too many wrong passcodes. Try again in 15 minutes." },
        status: 429,
      });
      clock.advance(15 * 60_000);
      await expect(login(OWNER_PASSCODE)).resolves.toHaveProperty("status", 200);
    });

    it("sign-out clears the cookie", async () => {
      const out = await run(logoutRoute(request("/api/auth/logout", { body: "" }), {}));
      expect(out.status).toBe(200);
      expect(out.headers.get("set-cookie")).toBe(
        "sf_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
      );
    });

    it("the live token route hands the phone a view token and an owner token", async () => {
      const { body, status } = await read(
        await run(liveTokenRoute(await ownerRequest(app, "/api/live/token"), {})),
      );
      expect(status).toBe(200);
      const tokens = decodeTokens(body);
      expect(tokens).toMatchObject({
        convexUrl: "https://convex.example",
        expiresAt: iso(Date.now() + 3_600_000),
      });
      const live = await t.query(api.live.feed, { token: tokens.token });
      expect(live.items.map((card) => card.id)).toStrictEqual(["p3", "p2", "p1"]);
      await t.mutation(api.owner.defer, { body: { id: "p3" }, token: tokens.ownerToken });
      await expect(ids()).resolves.toStrictEqual(["p2", "p1", "p3"]);
    });

    it("the live token route answers 503 without a Convex deployment", async () => {
      const offline = testApp({ settings: { convexUrl: "" } });
      const missing = await read(
        await runFeed(offline)(liveTokenRoute(await ownerRequest(offline, "/api/live/token"), {})),
      );
      expect(missing).toStrictEqual({ body: { error: "Convex is not configured" }, status: 503 });
    });

    it("the spacing setting needs a value", async () => {
      const answered = await read(
        await run(settingsRoute(await ownerRequest(app, "/api/settings", { body: "{}" }), {})),
      );
      expect(answered).toStrictEqual({ body: { error: "spacingMin required" }, status: 400 });
    });
  });

  describe("routes that work after the response", () => {
    it("a batch request is relayed to the pipeline webhook after the response", async () => {
      const server = fakeServer(() => new Response(null, { status: 200 }));
      const relayApp = testApp({
        fetch: server.send,
        settings: { webhookUrl: "https://pipeline.example/hook" },
      });
      const x = fakeX();
      const program = Effect.gen(function* () {
        const response = yield* batchRoute(
          yield* Effect.promise(() =>
            ownerRequest(relayApp, "/api/batch", {
              body: JSON.stringify({ count: "5", text: "  ideas about Effect  " }),
            }),
          ),
          {},
        );
        const queue = yield* BackgroundQueue;
        const ran = yield* queue.drain;
        return { ran, response };
      });
      const { ran, response } = await runPublishing(relayApp, x.layer)(program);
      const answered = await read(response);
      expect(answered).toMatchObject({ body: { ok: true, relay: true }, status: 200 });
      expect(ran).toBe(1);
      const hooks = server.seen.filter(
        (seen: SeenRequest) => seen.url === "https://pipeline.example/hook",
      );
      expect(hooks).toHaveLength(1);
      expect(hooks[0]?.body).toContain('"count":"5"');
      expect(hooks[0]?.body).toContain('"text":"ideas about Effect"');
    });

    it("a decided edit request is answered like the operation and relayed after the response", async () => {
      const relayApp = testApp({ settings: { webhookUrl: "" } });
      await storeMedia(relayApp.t, "m/p1.png");
      await runFeed(relayApp)(upsert([piece(1)]));
      const program = Effect.gen(function* () {
        const response = yield* decideRoute(
          yield* Effect.promise(() =>
            ownerRequest(relayApp, "/api/decide", {
              body: JSON.stringify({ action: "edit", id: "p1", note: "warmer" }),
            }),
          ),
          {},
        );
        const queue = yield* BackgroundQueue;
        return { ran: yield* queue.drain, response };
      });
      const { ran, response } = await runPublishing(relayApp, fakeX().layer)(program);
      await expect(read(response)).resolves.toMatchObject({
        body: { ok: true, relay: true },
        status: 200,
      });
      // Without PIPELINE_WEBHOOK_URL the relay task runs and does nothing.
      expect(ran).toBe(1);
    });
  });
});
