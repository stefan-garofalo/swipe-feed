// The parts of X's JSON answers the integration reads. Every field is optional and a field of the wrong type reads as
// absent, so an unexpected answer degrades to the same fallbacks the client always used instead of failing to decode.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

/** A string, number or boolean, read as its string form (ids may arrive as numbers). */
const Text = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform<string, boolean | number | string>({
      decode: String,
      encode: (value) => value,
    }),
  ),
);

/** An optional field; a value of another type reads as absent. */
const lenient = <S extends Schema.Top>(schema: S) =>
  Schema.optionalKey(schema.pipe(Schema.catchDecoding(() => Effect.succeedNone)));

/** Any JSON body: the response text parsed, or None when it is empty or not JSON. */
export const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

/** An error body: `detail`, `title` and `errors[].message`, the way the v2 API and the OAuth endpoints send them. */
export const ErrorBody = Schema.Struct({
  detail: lenient(Text),
  errors: lenient(Schema.Array(Schema.Struct({ message: lenient(Text) }))),
  title: lenient(Text),
});

const ProcessingFields = Schema.Struct({
  check_after_secs: lenient(Text),
  error: lenient(Schema.Struct({ message: lenient(Text) })),
  state: lenient(Text),
});
export type ProcessingInfo = typeof ProcessingFields.Type;

/** initialize / finalize / STATUS: the media id and, while X works on it, processing_info. */
export const MediaBody = Schema.Struct({
  data: lenient(Schema.Struct({ id: lenient(Text), processing_info: lenient(ProcessingFields) })),
});

/** POST /2/tweets: the created post. */
export const TweetBody = Schema.Struct({
  data: lenient(Schema.Struct({ id: lenient(Text), text: lenient(Text) })),
});

/** POST /2/oauth2/token. */
export const TokenBody = Schema.Struct({
  access_token: lenient(Text),
  error: lenient(Text),
  error_description: lenient(Text),
  expires_in: lenient(Text),
  refresh_token: lenient(Text),
  scope: lenient(Text),
});

/** GET /2/users/me. */
export const MeBody = Schema.Struct({
  data: lenient(Schema.Struct({ id: lenient(Text), name: lenient(Text), username: lenient(Text) })),
  detail: lenient(Text),
  title: lenient(Text),
});

/** Decodes a parsed body with one of the schemas above; no body, or one of another shape, reads as `empty`. */
export const readBody =
  <A, I>(schema: Schema.Codec<A, I>, empty: A) =>
  (json: Option.Option<Schema.Json>) =>
    Option.getOrElse(
      Option.flatMap(json, (value) => Schema.decodeUnknownOption(schema)(value)),
      () => empty,
    );

/** The first value that is set and not empty, else "". */
export const firstText = (...values: readonly (string | undefined)[]) =>
  values.find((value) => value !== undefined && value !== "") ?? "";
