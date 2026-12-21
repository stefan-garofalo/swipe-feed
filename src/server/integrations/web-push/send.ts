// One Web Push notification: web-push encrypts the payload (RFC 8291, aes128gcm) and signs the VAPID header, and the
// request goes out through the app's Fetcher like every other outgoing call.
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { generateRequestDetails } from "web-push";
import { Fetcher } from "../http/fetcher";
import { PushRejected } from "./errors";

export interface PushKeys {
  readonly privateKey: Redacted.Redacted;
  readonly publicKey: string;
  readonly subject: string;
}

export interface PushSubscription {
  readonly auth: string;
  readonly endpoint: string;
  readonly p256dh: string;
}

export interface Notification {
  readonly keys: PushKeys;
  readonly payload: string;
  readonly subscription: PushSubscription;
  /** How long the push service keeps the message for an offline device, in seconds. */
  readonly ttlSeconds: number;
  readonly urgency: "high" | "low" | "normal" | "very-low";
}

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** Builds the request web-push would send; fetch computes Content-Length itself. */
const requestFor = (notification: Notification) =>
  Effect.try({
    catch: (cause) => new PushRejected({ message: messageOf(cause) }),
    try: () => {
      const { keys, payload, subscription, ttlSeconds, urgency } = notification;
      const details = generateRequestDetails(
        {
          endpoint: subscription.endpoint,
          keys: { auth: subscription.auth, p256dh: subscription.p256dh },
        },
        payload,
        {
          TTL: ttlSeconds,
          urgency,
          vapidDetails: {
            privateKey: Redacted.value(keys.privateKey),
            publicKey: keys.publicKey,
            subject: keys.subject,
          },
        },
      );
      const headers = new Headers();
      for (const [name, value] of Object.entries(details.headers)) {
        if (name.toLowerCase() !== "content-length") {
          // Header values are numbers at runtime (TTL); Headers turns them into strings.
          headers.set(name, value);
        }
      }
      return {
        body: details.body === null ? null : new Uint8Array(details.body),
        endpoint: details.endpoint,
        headers,
        method: details.method,
      };
    },
  });

/** Sends one notification; PushRejected with the push service's status when it refuses (404/410: gone). */
export const sendNotification = Effect.fn("WebPush.send")(function* (notification: Notification) {
  const fetcher = yield* Fetcher;
  const request = yield* requestFor(notification);
  yield* fetcher
    .fetch({
      init: { body: request.body, headers: request.headers, method: request.method },
      url: request.endpoint,
    })
    .pipe(
      Effect.mapError((failure) => new PushRejected({ message: failure.message })),
      Effect.filterOrFail(
        (response) => response.status >= 200 && response.status <= 299,
        (response) =>
          new PushRejected({
            message: "Received unexpected response code",
            statusCode: response.status,
          }),
      ),
    );
});
