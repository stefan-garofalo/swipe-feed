// The connected account as kv 'x_oauth' stores it, and the PKCE state kept for a sign-in in progress. Both are written
// only by this feature; decoding keeps rows from older versions readable (a missing field reads as its empty value).
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const text = Schema.String.pipe(
  Schema.catchDecoding(() => Effect.succeedSome("")),
  Schema.withDecodingDefaultKey(Effect.succeed("")),
);
const nullableText = Schema.NullOr(Schema.String).pipe(
  Schema.catchDecoding(() => Effect.succeedSome(null)),
  Schema.withDecodingDefaultKey(Effect.succeed(null)),
);
const millis = Schema.Finite.pipe(
  Schema.catchDecoding(() => Effect.succeedSome(0)),
  Schema.withDecodingDefaultKey(Effect.succeed(0)),
);

export const StoredTokenSchema = Schema.Struct({
  /** sealed */
  access: text,
  connectedAt: text,
  expiresAt: millis,
  needsReconnect: nullableText,
  /** sealed */
  refresh: nullableText,
  refreshedAt: nullableText,
  scope: text,
  userId: text,
  username: text,
});
export type StoredToken = typeof StoredTokenSchema.Type;

export const decodeStoredToken = Schema.decodeUnknownOption(StoredTokenSchema);

/** kv 'x_pkce:<state>': where X sends the browser back, and the sealed PKCE verifier. */
const PendingSignIn = Schema.Struct({ redirectUri: text, verifier: text });

export const decodePendingSignIn = Schema.decodeUnknownOption(PendingSignIn);
