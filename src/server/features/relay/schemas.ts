// The parts of an edit or batch request's stored payload the relay reads (written by Convex: requests and threads).
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

/** A string or number, read as its string form; anything else, or nothing, reads as absent. */
const text = Schema.Union([Schema.String, Schema.Finite]).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform<string, number | string>({
      decode: String,
      encode: (value) => value,
    }),
  ),
  Schema.catchDecoding(() => Effect.succeedNone),
  Schema.optionalKey,
);

const RelayPayloadSchema = Schema.Struct({
  count: text,
  /** Reference image keys (refs/...). */
  images: Schema.Array(Schema.String).pipe(
    Schema.catchDecoding(() => Effect.succeedSome([])),
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  text,
  /** The thread an edit is for. */
  thread: text,
  title: text,
});

export type RelayPayload = typeof RelayPayloadSchema.Type;

export const decodeRelayPayload = Schema.decodeUnknownOption(RelayPayloadSchema);
