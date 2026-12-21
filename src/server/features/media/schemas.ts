// Request bodies of the media routes.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** A text field; absent or of another type reads as "" (the routes then refuse it with their own message). */
const text = Schema.String.pipe(
  Schema.catchDecoding(() => Effect.succeedSome("")),
  Schema.withDecodingDefaultKey(Effect.succeed("")),
);

/** POST /api/agent/media/token and /api/agent/media/commit. */
export const MediaKeyBody = Schema.Struct({ contentType: text, key: text });

/** The two events @vercel/blob/client sends to /api/upload: the token exchange, then the completion callback. */
export const UploadEvent = Schema.Union([
  Schema.Struct({
    payload: Schema.Struct({
      clientPayload: Schema.NullOr(Schema.String).pipe(
        Schema.withDecodingDefaultKey(Effect.succeed(null)),
      ),
      multipart: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
      pathname: Schema.String,
    }),
    type: Schema.Literal("blob.generate-client-token"),
  }),
  Schema.Struct({
    payload: Schema.Struct({
      blob: Schema.Struct({
        contentDisposition: text,
        contentType: text,
        downloadUrl: text,
        etag: text,
        pathname: text,
        url: text,
      }),
      tokenPayload: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
    type: Schema.Literal("blob.upload-completed"),
  }),
]);
