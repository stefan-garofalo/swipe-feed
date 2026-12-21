import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "@/lib/backend";
import { upsertItems } from "@/lib/feed/items";
import {
  notifyNewDrafts,
  pushStatus,
  pushSubscribe,
  pushUnsubscribe,
  sendPush,
  setPushSender,
  vapidConfig,
} from "@/lib/push";
import type { PushSend } from "@/lib/push";
import { addMedia, body, clock, must, rome, rows, testBackend } from "./helpers";
import type { TestConvex } from "./helpers";
import type * as WebPush from "web-push";

// SAFETY: web-push is CJS and loaded through createRequire; this is the module's own published type.
const webpush = createRequire(import.meta.url)("web-push") as typeof WebPush;
const KEYS = webpush.generateVAPIDKeys();
const ENDPOINT = "https://push.example/subscription/abc123xyz";
const SUB = {
  endpoint: ENDPOINT,
  keys: {
    auth: "tBHItJI5svbpez7NY4XR4w",
    p256dh:
      "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0tXTbxMkqqS4fh6dLxtpLf9kxtJEpj2S9xwA",
  },
  userAgent: "TestAgent/1.0",
};

let db: Backend;
let t: TestConvex;
const subs = () => rows(t, "pushSubscriptions");
const VAPID_VARS = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const;
const envSnap = new Map<string, string | undefined>();
const sent = (): ReturnType<PushSend> =>
  Promise.resolve({ body: "", headers: {}, statusCode: 201 });
const failWith = (message: string, statusCode: number): ReturnType<PushSend> =>
  Promise.reject(Object.assign(new Error(message), { statusCode }));
/** The JSON payload of the nth push the fake sender received. */
const sentPayload = (send: { mock: { calls: Parameters<PushSend>[] } }, n = 0) =>
  JSON.parse(String(must(send.mock.calls[n], `push call ${n}`)[1]));
const piece = (n: number) => ({
  caption: `Caption ${n}`,
  created: new Date(rome("2026-12-21", "09:00")).toISOString(),
  id: `p${n}`,
  kind: "still" as const,
  media: "m/p1.png",
  num: n,
  title: `Piece ${n}`,
  version: 1,
});

const setVapid = (on: boolean) => {
  if (on) {
    process.env.VAPID_PUBLIC_KEY = KEYS.publicKey;
    process.env.VAPID_PRIVATE_KEY = KEYS.privateKey;
    process.env.VAPID_SUBJECT = "mailto:owner@example.com";
  } else {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;
  }
};

describe("web push", () => {
  beforeEach(async () => {
    for (const k of VAPID_VARS) {
      envSnap.set(k, process.env[k]);
    }
    setPushSender(null);
    clock.set(rome("2026-12-21", "10:00"));
    ({ backend: db, t } = testBackend());
    await addMedia(t, "m/p1.png");
  });
  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
    setPushSender(null);
    for (const [k, v] of envSnap) {
      if (v === undefined) {
        Reflect.deleteProperty(process.env, k);
      } else {
        process.env[k] = v;
      }
    }
  });

  describe("vapid config", () => {
    it("is null when keys are missing", () => {
      setVapid(false);
      expect(vapidConfig()).toBeNull();
    });

    it("loads when all three are set", () => {
      setVapid(true);
      expect(vapidConfig()).toStrictEqual({
        privateKey: KEYS.privateKey,
        publicKey: KEYS.publicKey,
        subject: "mailto:owner@example.com",
      });
    });
  });

  describe("push subscription CRUD", () => {
    beforeEach(() => setVapid(true));

    it("subscribes and reports status", async () => {
      const before = await body(await pushStatus(db, ENDPOINT));
      expect(before.subscribed).toBeFalsy();
      const subscribed = await body(await pushSubscribe(db, SUB));
      expect(subscribed.ok).toBeTruthy();
      const st = await body(await pushStatus(db, ENDPOINT));
      expect(st).toMatchObject({ configured: true, publicKey: KEYS.publicKey, subscribed: true });
      const stored = await subs();
      const row = must(
        stored.find((r) => r.endpoint === ENDPOINT),
        "stored subscription",
      );
      expect(row).toMatchObject({
        auth: SUB.keys.auth,
        p256dh: SUB.keys.p256dh,
        userAgent: "TestAgent/1.0",
      });
    });

    it("unsubscribes", async () => {
      await pushSubscribe(db, SUB);
      const st = await body(await pushStatus(db, ENDPOINT));
      expect(st.subscribed).toBeTruthy();
      const gone = await body(await pushUnsubscribe(db, { endpoint: ENDPOINT }));
      expect(gone.subscribed).toBeFalsy();
      await expect(subs()).resolves.toHaveLength(0);
    });

    it("upserts the same endpoint with new keys", async () => {
      await pushSubscribe(db, SUB);
      const next = {
        ...SUB,
        keys: { ...SUB.keys, auth: "abcdefghijklmnopqrstuv" },
        userAgent: "Other/2",
      };
      await pushSubscribe(db, next);
      const stored = await subs();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ auth: "abcdefghijklmnopqrstuv", userAgent: "Other/2" });
    });

    it("refuses a bad endpoint", async () => {
      const r = await body(
        await pushSubscribe(db, { endpoint: "http://insecure", keys: SUB.keys }),
      );
      expect(r.status).toBe(400);
    });

    it("returns 503 when VAPID is not configured", async () => {
      setVapid(false);
      const r = await body(await pushSubscribe(db, SUB));
      expect(r.status).toBe(503);
    });
  });

  describe("push dispatch", () => {
    it("skips gracefully when VAPID env vars are absent", async () => {
      setVapid(false);
      const send = vi.fn<PushSend>();
      const r = await sendPush(db, { body: "b", title: "t" }, send);
      expect(r).toStrictEqual({ removed: 0, sent: 0, skipped: true });
      expect(send).not.toHaveBeenCalled();
    });

    it("sends to stored subscriptions", async () => {
      setVapid(true);
      await pushSubscribe(db, SUB);
      const send = vi.fn<PushSend>(sent);
      const r = await sendPush(
        db,
        { body: "2 new posts ready to swipe", title: "New drafts ready" },
        send,
      );
      expect(r).toStrictEqual({ removed: 0, sent: 1, skipped: false });
      expect(send).toHaveBeenCalledOnce();
      const call = must(send.mock.calls[0], "push call");
      expect(call[0]).toMatchObject({
        endpoint: ENDPOINT,
        keys: { auth: SUB.keys.auth, p256dh: SUB.keys.p256dh },
      });
      expect(sentPayload(send)).toStrictEqual({
        body: "2 new posts ready to swipe",
        title: "New drafts ready",
        url: "/",
      });
    });

    it("removes 410 Gone subscriptions", async () => {
      setVapid(true);
      await pushSubscribe(db, SUB);
      await pushSubscribe(db, { ...SUB, endpoint: "https://push.example/subscription/other" });
      const send = vi.fn<PushSend>((sub) =>
        sub.endpoint === ENDPOINT ? failWith("Gone", 410) : sent(),
      );
      const r = await sendPush(db, { body: "b", title: "t" }, send);
      expect(r).toStrictEqual({ removed: 1, sent: 1, skipped: false });
      const left = await subs();
      expect(left.map((x) => x.endpoint)).toStrictEqual([
        "https://push.example/subscription/other",
      ]);
    });

    it("also cleans up on 404", async () => {
      setVapid(true);
      await pushSubscribe(db, SUB);
      const send = vi.fn<PushSend>(() => failWith("Not Found", 404));
      const r = await sendPush(db, { body: "b", title: "t" }, send);
      expect(r.removed).toBe(1);
      await expect(subs()).resolves.toHaveLength(0);
    });
  });

  describe("POST /api/agent/items triggers push when added > 0", () => {
    it("notifies after new drafts land", async () => {
      setVapid(true);
      await pushSubscribe(db, SUB);
      const send = vi.fn<PushSend>(sent);
      setPushSender(send);
      const r = await body(await upsertItems(db, [piece(1), piece(2)]));
      expect(r).toMatchObject({ added: 2, ok: true });
      expect(send).toHaveBeenCalledOnce();
      expect(sentPayload(send)).toMatchObject({
        body: "2 new posts ready to swipe",
        title: "New drafts ready",
      });
    });

    it("does not notify when only versions update (added = 0)", async () => {
      setVapid(true);
      await pushSubscribe(db, SUB);
      const send = vi.fn<PushSend>(sent);
      setPushSender(send);
      await upsertItems(db, [piece(1)]);
      expect(send).toHaveBeenCalledOnce();
      send.mockClear();
      // same version
      const r = await body(await upsertItems(db, [piece(1)]));
      expect(r.added).toBe(0);
      expect(send).not.toHaveBeenCalled();
    });

    it("still upserts when VAPID is absent (push no-op)", async () => {
      setVapid(false);
      const send = vi.fn<PushSend>();
      setPushSender(send);
      const r = await body(await upsertItems(db, [piece(1)]));
      expect(r).toMatchObject({ added: 1, ok: true });
      expect(send).not.toHaveBeenCalled();
    });

    it("still upserts when sendPush throws", async () => {
      setVapid(true);
      await pushSubscribe(db, SUB);
      setPushSender(() => Promise.reject(new Error("network down")));
      const r = await body(await upsertItems(db, [piece(3)]));
      expect(r).toMatchObject({ added: 1, ok: true });
    });

    it("notifyNewDrafts wording for a single draft", async () => {
      setVapid(true);
      await pushSubscribe(db, SUB);
      const send = vi.fn<PushSend>(sent);
      setPushSender(send);
      const r = await notifyNewDrafts(db, 1);
      expect(r.sent).toBe(1);
      expect(sentPayload(send).body).toBe("1 new post ready to swipe");
    });
  });
});
