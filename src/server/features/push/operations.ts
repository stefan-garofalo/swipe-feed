// Web Push for the owner: store subscriptions (in Convex), send when new or regenerated drafts land. A push failure
// never breaks the call that triggered it.
import { api } from "@convex/_generated/api";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ConvexBackend } from "../../integrations/convex/backend";
import { sendNotification } from "../../integrations/web-push/send";
import type { PushKeys } from "../../integrations/web-push/send";
import { AppConfig } from "../../platform/config/app-config";
import type { AppSettings } from "../../platform/config/app-config";
import { BadRequest, ConfigMissing } from "../../platform/http/errors";
import type { PushPayload, PushResult } from "./contract";
import type { Subscription } from "./schemas";

const ENDPOINT = /^https:\/\/\S{10,2000}$/u;
const KEY = /^[A-Za-z0-9_\-+/=]{10,200}$/u;
const SUBJECT = /^mailto:.+|^https?:\/\//iu;
const TTL_SECONDS = 60 * 60 * 12;
const SKIPPED: PushResult = { removed: 0, sent: 0, skipped: true };

/** All three VAPID values present and usable; otherwise push is a no-op. */
export const vapidKeys = (settings: AppSettings): Option.Option<PushKeys> =>
  Option.filter(settings.vapid, (keys) => SUBJECT.test(keys.subject));

const notConfigured = () =>
  new ConfigMissing({
    message: "Web Push is not configured (set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT)",
  });

/** The public VAPID key for PushManager.subscribe; 503 when push is not configured. */
export const publicKey = Effect.gen(function* () {
  const keys = yield* Effect.fromOption(vapidKeys(yield* AppConfig)).pipe(
    Effect.mapError(notConfigured),
  );
  return keys.publicKey;
});

/** Whether this browser's subscription is stored; always says whether push is configured. */
export const pushStatus = Effect.fn("Push.status")(function* (endpoint: string | null) {
  const backend = yield* ConvexBackend;
  const keys = vapidKeys(yield* AppConfig);
  const subscribed =
    endpoint !== null && ENDPOINT.test(endpoint)
      ? yield* backend.query(api.push.has, { endpoint })
      : false;
  return {
    configured: Option.isSome(keys),
    ok: true,
    publicKey: Option.match(keys, { onNone: () => null, onSome: (found) => found.publicKey }),
    subscribed,
  };
});

export const pushSubscribe = Effect.fn("Push.subscribe")(function* (body: Subscription) {
  const backend = yield* ConvexBackend;
  if (Option.isNone(vapidKeys(yield* AppConfig))) {
    return yield* notConfigured();
  }
  const endpoint = body.endpoint.trim();
  const p256dh = body.keys.p256dh.trim();
  const auth = body.keys.auth.trim();
  if (!ENDPOINT.test(endpoint)) {
    return yield* new BadRequest({ message: "bad endpoint" });
  }
  if (!(KEY.test(p256dh) && KEY.test(auth))) {
    return yield* new BadRequest({ message: "bad subscription keys" });
  }
  const userAgent = body.userAgent.slice(0, 400);
  yield* backend.mutation(api.push.subscribe, {
    auth,
    endpoint,
    p256dh,
    userAgent: userAgent === "" ? null : userAgent,
  });
  return { ok: true, subscribed: true };
});

export const pushUnsubscribe = Effect.fn("Push.unsubscribe")(function* (body: {
  readonly endpoint: string;
}) {
  const backend = yield* ConvexBackend;
  const endpoint = body.endpoint.trim();
  if (!ENDPOINT.test(endpoint)) {
    return yield* new BadRequest({ message: "bad endpoint" });
  }
  yield* backend.mutation(api.push.unsubscribe, { endpoint });
  return { ok: true, subscribed: false };
});

type Delivery = "failed" | "removed" | "sent";

/** Sends to every stored subscription and drops the ones the push service says are gone (404/410). */
export const sendPush = Effect.fn("Push.send")(function* (payload: PushPayload) {
  const backend = yield* ConvexBackend;
  const keys = vapidKeys(yield* AppConfig);
  if (Option.isNone(keys)) {
    yield* Effect.logInfo("web-push skipped: VAPID not configured");
    return SKIPPED;
  }
  const rows = yield* backend.query(api.push.list, {});
  const body = JSON.stringify({
    body: payload.body,
    title: payload.title,
    url: payload.url ?? "/",
  });
  const deliveries = yield* Effect.forEach(
    rows,
    (row) =>
      sendNotification({
        keys: keys.value,
        payload: body,
        subscription: row,
        ttlSeconds: TTL_SECONDS,
        urgency: "normal",
      }).pipe(
        Effect.as<Delivery>("sent"),
        Effect.catchTag("PushRejected", (rejected) => {
          if (rejected.statusCode === 404 || rejected.statusCode === 410) {
            return backend.mutation(api.push.unsubscribe, { endpoint: row.endpoint }).pipe(
              Effect.andThen(Effect.logInfo("web-push removed expired subscription")),
              Effect.annotateLogs({
                endpoint: row.endpoint.slice(0, 80),
                status: rejected.statusCode,
              }),
              Effect.as<Delivery>("removed"),
            );
          }
          return Effect.logError("web-push send failed").pipe(
            Effect.annotateLogs({ reason: rejected.statusCode ?? rejected.message }),
            Effect.as<Delivery>("failed"),
          );
        }),
      ),
    { concurrency: "unbounded" },
  );
  const result: PushResult = {
    removed: deliveries.filter((delivery) => delivery === "removed").length,
    sent: deliveries.filter((delivery) => delivery === "sent").length,
    skipped: false,
  };
  return result;
});

/** Sends, and never fails: any problem is logged and reads as skipped. */
const notify = (payload: PushPayload) =>
  sendPush(payload).pipe(
    Effect.catchCause((cause) =>
      Effect.as(Effect.logError("web-push notify failed", cause), SKIPPED),
    ),
  );

/** Tells the owner new drafts are ready. Safe to call right after the agent's upsert; never fails. */
export const notifyNewDrafts = (added: number) =>
  added <= 0
    ? Effect.succeed(SKIPPED)
    : notify({
        body: `${added} new post${added === 1 ? "" : "s"} ready to swipe`,
        title: "New drafts ready",
        url: "/",
      });

/** Tells the owner that cards sent back for regeneration are back in the feed. Never fails. */
export const notifyRevisions = (landed: number) =>
  landed <= 0
    ? Effect.succeed(SKIPPED)
    : notify({
        body: `${landed} regenerated card${landed === 1 ? " is" : "s are"} back at the top of your feed`,
        title: "Revised drafts ready",
        url: "/",
      });

/**
 * Quote posts cannot go out through the X API on self-serve plans: tell the owner the hand-off view is ready.
 * Never fails.
 */
export const notifyQuoteReady = (requestId: string, title: string) =>
  notify({
    body: title === "" ? "Open Swipe Feed to post the quote in X" : title,
    title: "Quote post ready",
    url: `/?handoff=${encodeURIComponent(requestId)}`,
  });
