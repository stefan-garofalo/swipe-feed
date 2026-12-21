// The request payloads the publisher reads (written by Convex when the owner approves a post or a thread), and the
// body of POST /api/follow-up. Payload fields keep their old tolerant reading: a missing or mistyped field reads as
// empty, and the publisher then refuses the request with its own message ("caption is empty", ...).
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

/** A string or number, as its string form; anything else reads as "". */
const text = Schema.Union([Schema.String, Schema.Finite]).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform<string, number | string>({
      decode: String,
      encode: (value) => value,
    }),
  ),
  Schema.catchDecoding(() => Effect.succeedSome("")),
  Schema.withDecodingDefaultKey(Effect.succeed("")),
);

/** A number, or null for anything else. */
const num = Schema.NullOr(Schema.Finite).pipe(
  Schema.catchDecoding(() => Effect.succeedSome(null)),
  Schema.withDecodingDefaultKey(Effect.succeed(null)),
);

/** A post: its caption, its media key, the piece number and the post it quotes. */
const PostPayloadSchema = Schema.Struct({
  caption: text,
  media: text,
  num,
  quoteUrl: text,
});
export type PostPayload = typeof PostPayloadSchema.Type;

const ThreadPart = Schema.Struct({
  itemId: Schema.NullOr(Schema.String).pipe(
    Schema.catchDecoding(() => Effect.succeedSome(null)),
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  num,
  text,
});
export type WantPart = typeof ThreadPart.Type;

/** A thread: its parts in posting order. */
const ThreadPayloadSchema = Schema.Struct({
  parts: Schema.Array(
    ThreadPart.pipe(
      Schema.catchDecoding(() => Effect.succeedSome({ itemId: null, num: null, text: "" })),
    ),
  ).pipe(
    Schema.catchDecoding(() => Effect.succeedSome([])),
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
});

export const EMPTY_POST: PostPayload = { caption: "", media: "", num: null, quoteUrl: "" };

export const decodePostPayload = Schema.decodeUnknownOption(PostPayloadSchema);
export const decodeThreadPayload = Schema.decodeUnknownOption(ThreadPayloadSchema);

/** POST /api/follow-up. */
export const FollowUpBody = Schema.Struct({
  publish: Schema.optionalKey(Schema.Boolean),
  relay: Schema.optionalKey(Schema.Boolean),
  requestId: Schema.NonEmptyString,
  runAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
