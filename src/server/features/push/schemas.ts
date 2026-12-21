// Bodies of POST /api/push/subscribe and /api/push/unsubscribe, read the way the routes always read them: a missing or
// non-text field is "", so the endpoint and key checks refuse it with their own message.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const text = Schema.String.pipe(
  Schema.catchDecoding(() => Effect.succeedSome("")),
  Schema.withDecodingDefaultKey(Effect.succeed("")),
);

export const SubscribeBody = Schema.Struct({
  endpoint: text,
  keys: Schema.Struct({ auth: text, p256dh: text }).pipe(
    Schema.catchDecoding(() => Effect.succeedSome({ auth: "", p256dh: "" })),
    Schema.withDecodingDefaultKey(Effect.succeed({ auth: "", p256dh: "" })),
  ),
  userAgent: text,
});
export type Subscription = typeof SubscribeBody.Type;

export const UnsubscribeBody = Schema.Struct({ endpoint: text });
