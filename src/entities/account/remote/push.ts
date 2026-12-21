// Web Push on this device: the service worker, the browser subscription and the server's copy of it. iPhone Safari
// offers push only to a home-screen app, so outside one the state says how to get there (detected by capability:
// `navigator.standalone` exists only on iOS, `PushManager` only where push works).
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { DeviceFailed, getJson, postJson, runOutcome, runTask } from "@/integrations/effect";
import type { PushState } from "../model";

const StatusSchema = Schema.Struct({ configured: Schema.Boolean, subscribed: Schema.Boolean });
const VapidSchema = Schema.Struct({ publicKey: Schema.String });
const Ok = Schema.Struct({});

const device = <A>(message: string, run: () => Promise<A>) =>
  Effect.tryPromise({ catch: () => new DeviceFailed({ message }), try: run });

const supported = () => "serviceWorker" in navigator && "PushManager" in window;

/** Running as an installed home-screen app (the display mode, or iOS's own flag). */
const installed = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  ("standalone" in navigator && navigator.standalone === true);

/** An iPhone browser tab: push needs Add to Home Screen first. */
const iosTab = () => "standalone" in navigator && !installed() && !("PushManager" in window);

const urlB64ToUint8 = (b64: string) => {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(raw, (char) => char.codePointAt(0) ?? 0);
};

/** Register the service worker once at start; without one the feed works and only push stays off. */
export const registerWorker = () =>
  runTask(
    "serviceWorker" in navigator
      ? device("no service worker", () =>
          navigator.serviceWorker.register("/sw.js", { scope: "/" }),
        ).pipe(Effect.ignore)
      : Effect.void,
  );

const currentSubscription = device("no service worker", async () => {
  const registration = await navigator.serviceWorker.ready;
  return await registration.pushManager.getSubscription();
});

export const checkPush = (): Promise<PushState> =>
  runTask(
    Effect.gen(function* () {
      if (iosTab()) {
        return {
          kind: "unavailable",
          reason: "On iPhone: Share → Add to Home Screen, then open the app and turn this on",
        } satisfies PushState;
      }
      const subscription = supported()
        ? yield* currentSubscription.pipe(Effect.orElseSucceed(() => null))
        : null;
      const query =
        subscription === null ? "" : `?endpoint=${encodeURIComponent(subscription.endpoint)}`;
      const status = yield* getJson(`/api/push/status${query}`, StatusSchema);
      if (!status.configured) {
        return {
          kind: "unavailable",
          reason: "Not set up: add VAPID keys in Vercel",
        } satisfies PushState;
      }
      if (!supported()) {
        return {
          kind: "unavailable",
          reason: "This browser does not support Web Push",
        } satisfies PushState;
      }
      return status.subscribed
        ? ({ kind: "on" } satisfies PushState)
        : ({ hint: null, kind: "off" } satisfies PushState);
    }).pipe(
      Effect.orElseSucceed((): PushState => ({ hint: "Could not check push status", kind: "off" })),
    ),
  );

const permissionDenied: PushState = {
  hint: "Permission denied: allow notifications in browser settings",
  kind: "off",
};

/** Ask for permission, subscribe this device and store the subscription on the server. */
export const enablePush = () =>
  runOutcome(
    Effect.gen(function* () {
      const permission = yield* device("Notifications are not available", () =>
        Notification.requestPermission(),
      );
      if (permission !== "granted") {
        return permissionDenied;
      }
      const { publicKey } = yield* getJson("/api/push/vapid", VapidSchema);
      const subscription = yield* device("Could not subscribe this device", async () => {
        const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        await navigator.serviceWorker.ready;
        const existing = await registration.pushManager.getSubscription();
        return await (existing ??
          registration.pushManager.subscribe({
            applicationServerKey: urlB64ToUint8(publicKey),
            userVisibleOnly: true,
          }));
      });
      const json = subscription.toJSON();
      yield* postJson(
        "/api/push/subscribe",
        {
          endpoint: json.endpoint ?? subscription.endpoint,
          keys: { auth: json.keys?.auth ?? "", p256dh: json.keys?.p256dh ?? "" },
          userAgent: navigator.userAgent,
        },
        Ok,
      );
      return { kind: "on" } satisfies PushState;
    }),
  );

/** Forget this device's subscription here and at the browser. */
export const disablePush = () =>
  runOutcome(
    Effect.gen(function* () {
      const subscription = yield* currentSubscription;
      if (subscription !== null) {
        yield* postJson("/api/push/unsubscribe", { endpoint: subscription.endpoint }, Ok).pipe(
          Effect.ignore,
        );
        yield* device("Could not unsubscribe", () => subscription.unsubscribe()).pipe(
          Effect.ignore,
        );
      }
      return { hint: null, kind: "off" } satisfies PushState;
    }),
  );
