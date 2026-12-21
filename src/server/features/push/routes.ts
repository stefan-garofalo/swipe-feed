// /api/push/*: the phone's subscription and the VAPID key it subscribes with. Owner only.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AppConfig } from "../../platform/config/app-config";
import { decodeBody, searchParams } from "../../platform/http/request";
import { json } from "../../platform/http/response";
import { ownerRoute } from "../../platform/http/route";
import { publicKey, pushStatus, pushSubscribe, pushUnsubscribe, vapidKeys } from "./operations";
import { SubscribeBody, UnsubscribeBody } from "./schemas";

/** ?endpoint=... → whether that subscription is stored; always includes configured + publicKey. */
export const statusRoute = ownerRoute((request: Request) =>
  Effect.map(pushStatus(searchParams(request).get("endpoint")), json),
);

export const subscribeRoute = ownerRoute((request: Request) =>
  decodeBody(SubscribeBody, request).pipe(Effect.flatMap(pushSubscribe), Effect.map(json)),
);

export const unsubscribeRoute = ownerRoute((request: Request) =>
  decodeBody(UnsubscribeBody, request).pipe(Effect.flatMap(pushUnsubscribe), Effect.map(json)),
);

/** The public VAPID key for PushManager.subscribe. */
export const vapidRoute = ownerRoute(() =>
  Effect.gen(function* () {
    const key = yield* publicKey;
    const configured = Option.isSome(vapidKeys(yield* AppConfig));
    return json({ configured, ok: true, publicKey: key });
  }),
);
