import * as Schema from "effect/Schema";

/** The push service refused the notification (`statusCode`), or it could not be built or sent. */
export class PushRejected extends Schema.TaggedError<
  PushRejected,
  { readonly brand: unique symbol }
>()("PushRejected", {
  message: Schema.String,
  statusCode: Schema.optionalKey(Schema.Finite),
}) {}
