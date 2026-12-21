import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { generateVAPIDKeys } from "web-push";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import type { Json } from "../convex/lib/json";
import {
  notifyNewDrafts,
  notifyRevisions,
  sendPush,
  vapidKeys,
} from "@/server/features/push/operations";
import { statusRoute, subscribeRoute, unsubscribeRoute } from "@/server/features/push/routes";
import { runWith, SERVER_SECRET, testApp, testSettings } from "./support/app";
import type { TestApp, TestConvex } from "./support/app";
import { addMedia, clock, rome, rows } from "./support/convex";
import { must } from "./support/publish";
import { ownerRequest, pushService, subscriber } from "./support/push";
import type { PushDelivery } from "./support/push";

const KEYS = generateVAPIDKeys();
const VAPID = Option.some({
  privateKey: Redacted.make(KEYS.privateKey),
  publicKey: KEYS.publicKey,
  subject: "mailto:owner@example.com",
});
const ENDPOINT = "https://push.example/subscription/abc123xyz";
const OTHER = "https://push.example/subscription/other";

let app: TestApp;
let t: TestConvex;
let browser: ReturnType<typeof subscriber>;
let service: ReturnType<typeof pushService>;

const subs = () => rows(t, "pushSubscriptions");

/** A fresh app with VAPID set (or not) and `respond` as the push service. */
const start = async (
  vapid: boolean,
  respond?: Parameters<typeof pushService>[0],
): Promise<void> => {
  service = pushService(respond);
  app = testApp({ fetch: service.send, settings: { vapid: vapid ? VAPID : Option.none() } });
  ({ t } = app);
  await addMedia(t, "m/p1.png");
};

const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

/** The route's answer: its status and JSON body. */
const call = async (response: Response) => {
  const text = await response.text();
  return { body: decodeJson(text), status: response.status };
};

const subscribe = async (subscription: Json) =>
  await call(
    await runWith(app)(
      subscribeRoute(
        await ownerRequest(app, "/api/push/subscribe", {
          body: JSON.stringify(subscription),
          method: "POST",
        }),
        {},
      ),
    ),
  );

const pushStatus = async (endpoint: string) =>
  await call(
    await runWith(app)(
      statusRoute(
        await ownerRequest(app, `/api/push/status?endpoint=${encodeURIComponent(endpoint)}`),
        {},
      ),
    ),
  );

const unsubscribe = async (endpoint: string) =>
  await call(
    await runWith(app)(
      unsubscribeRoute(
        await ownerRequest(app, "/api/push/unsubscribe", {
          body: JSON.stringify({ endpoint }),
          method: "POST",
        }),
        {},
      ),
    ),
  );

const send = (title: string, body: string) => runWith(app)(sendPush({ body, title }));

/** The notification the push service received, decrypted with the browser's keys. */
const payloadOf = (delivery: PushDelivery | undefined) =>
  decodeJson(browser.decrypt(must(delivery, "push delivery").body));

/** What the agent's upsert route does: store the drafts, then tell the owner (never failing the upsert). */
const upsertAndNotify = async (items: Json) => {
  const result = await t.mutation(api.feed.upsert, { items, secret: SERVER_SECRET });
  const added = "added" in result ? result.added : 0;
  const landed = "landed" in result ? result.landed : 0;
  await runWith(app)(Effect.all([notifyNewDrafts(added), notifyRevisions(landed)]));
  return result;
};

const piece = (n: number) => ({
  caption: `Caption ${n}`,
  created: new Date(rome("2026-12-21", "09:00")).toISOString(),
  id: `p${n}`,
  kind: "still",
  media: "m/p1.png",
  num: n,
  title: `Piece ${n}`,
  version: 1,
});

describe("web push", () => {
  beforeEach(async () => {
    clock.set(rome("2026-12-21", "10:00"));
    browser = subscriber(ENDPOINT);
    await start(true);
  });
  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
  });

  describe("vapid config", () => {
    it("is none when keys are missing", () => {
      expect(Option.isNone(vapidKeys(testSettings({ vapid: Option.none() })))).toBeTruthy();
    });

    it("loads when all three are set", () => {
      const keys = vapidKeys(testSettings({ vapid: VAPID }));
      expect(
        Option.map(keys, (found) => ({ ...found, privateKey: Redacted.value(found.privateKey) })),
      ).toStrictEqual(
        Option.some({
          privateKey: KEYS.privateKey,
          publicKey: KEYS.publicKey,
          subject: "mailto:owner@example.com",
        }),
      );
    });
  });

  describe("push subscription CRUD", () => {
    it("subscribes and reports status", async () => {
      const before = await pushStatus(ENDPOINT);
      expect(before.body).toMatchObject({ subscribed: false });
      const subscribed = await subscribe(browser.subscription);
      expect(subscribed).toStrictEqual({ body: { ok: true, subscribed: true }, status: 200 });
      const after = await pushStatus(ENDPOINT);
      expect(after.body).toMatchObject({
        configured: true,
        publicKey: KEYS.publicKey,
        subscribed: true,
      });
      const stored = await subs();
      const row = must(
        stored.find((found) => found.endpoint === ENDPOINT),
        "stored subscription",
      );
      expect(row).toMatchObject({
        auth: browser.subscription.keys.auth,
        p256dh: browser.subscription.keys.p256dh,
        userAgent: "TestAgent/1.0",
      });
    });

    it("unsubscribes", async () => {
      await subscribe(browser.subscription);
      const before = await pushStatus(ENDPOINT);
      expect(before.body).toMatchObject({ subscribed: true });
      const gone = await unsubscribe(ENDPOINT);
      expect(gone.body).toMatchObject({ subscribed: false });
      await expect(subs()).resolves.toHaveLength(0);
    });

    it("upserts the same endpoint with new keys", async () => {
      await subscribe(browser.subscription);
      await subscribe({
        ...browser.subscription,
        keys: { ...browser.subscription.keys, auth: "abcdefghijklmnopqrstuv" },
        userAgent: "Other/2",
      });
      const stored = await subs();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ auth: "abcdefghijklmnopqrstuv", userAgent: "Other/2" });
    });

    it("refuses a bad endpoint", async () => {
      const refused = await subscribe({
        endpoint: "http://insecure",
        keys: browser.subscription.keys,
      });
      expect(refused).toStrictEqual({ body: { error: "bad endpoint" }, status: 400 });
    });

    it("returns 503 when VAPID is not configured", async () => {
      await start(false);
      const refused = await subscribe(browser.subscription);
      expect(refused.status).toBe(503);
    });
  });

  describe("push dispatch", () => {
    it("skips gracefully when VAPID is not configured", async () => {
      await start(false);
      await expect(send("t", "b")).resolves.toStrictEqual({
        removed: 0,
        sent: 0,
        skipped: true,
      });
      expect(service.seen).toHaveLength(0);
    });

    it("sends to stored subscriptions", async () => {
      await subscribe(browser.subscription);
      await expect(send("New drafts ready", "2 new posts ready to swipe")).resolves.toStrictEqual({
        removed: 0,
        sent: 1,
        skipped: false,
      });
      expect(service.seen).toHaveLength(1);
      const [delivery] = service.seen;
      expect({
        encoding: delivery?.headers.get("content-encoding"),
        method: delivery?.method,
        ttl: delivery?.headers.get("ttl"),
        url: delivery?.url,
      }).toStrictEqual({ encoding: "aes128gcm", method: "POST", ttl: "43200", url: ENDPOINT });
      // Readable only with this subscription's keys: it went to the right browser.
      expect(payloadOf(delivery)).toStrictEqual({
        body: "2 new posts ready to swipe",
        title: "New drafts ready",
        url: "/",
      });
    });

    it("removes 410 Gone subscriptions", async () => {
      await start(
        true,
        (delivery) => new Response(null, { status: delivery.url === ENDPOINT ? 410 : 201 }),
      );
      await subscribe(browser.subscription);
      await subscribe(subscriber(OTHER).subscription);
      await expect(send("t", "b")).resolves.toStrictEqual({ removed: 1, sent: 1, skipped: false });
      const left = await subs();
      expect(left.map((row) => row.endpoint)).toStrictEqual([OTHER]);
    });

    it("also cleans up on 404", async () => {
      await start(true, () => new Response(null, { status: 404 }));
      await subscribe(browser.subscription);
      const result = await send("t", "b");
      expect(result.removed).toBe(1);
      await expect(subs()).resolves.toHaveLength(0);
    });
  });

  describe("POST /api/agent/items triggers push when added > 0", () => {
    it("notifies after new drafts land", async () => {
      await subscribe(browser.subscription);
      const result = await upsertAndNotify([piece(1), piece(2)]);
      expect(result).toMatchObject({ added: 2, ok: true });
      expect(service.seen).toHaveLength(1);
      expect(payloadOf(service.seen[0])).toMatchObject({
        body: "2 new posts ready to swipe",
        title: "New drafts ready",
      });
    });

    it("does not notify when only versions update (added = 0)", async () => {
      await subscribe(browser.subscription);
      await upsertAndNotify([piece(1)]);
      expect(service.seen).toHaveLength(1);
      // same version
      const again = await upsertAndNotify([piece(1)]);
      expect(again).toMatchObject({ added: 0 });
      expect(service.seen).toHaveLength(1);
    });

    it("still upserts when VAPID is absent (push no-op)", async () => {
      await start(false);
      const result = await upsertAndNotify([piece(1)]);
      expect(result).toMatchObject({ added: 1, ok: true });
      expect(service.seen).toHaveLength(0);
    });

    it("still upserts when the push service is unreachable", async () => {
      await start(true, () => {
        throw new Error("network down");
      });
      await subscribe(browser.subscription);
      const result = await upsertAndNotify([piece(3)]);
      expect(result).toMatchObject({ added: 1, ok: true });
    });

    it("notifyNewDrafts wording for a single draft", async () => {
      await subscribe(browser.subscription);
      const result = await runWith(app)(notifyNewDrafts(1));
      expect(result.sent).toBe(1);
      expect(payloadOf(service.seen[0])).toMatchObject({ body: "1 new post ready to swipe" });
    });
  });
});
