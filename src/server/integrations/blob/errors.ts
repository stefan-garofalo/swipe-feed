import * as Schema from "effect/Schema";

/** A stored object could not be read (missing, or Blob failed); the publisher retries later. */
export class BlobUnreadable extends Schema.TaggedError<
  BlobUnreadable,
  { readonly brand: unique symbol }
>()("BlobUnreadable", {
  key: Schema.String,
  message: Schema.String,
}) {}
